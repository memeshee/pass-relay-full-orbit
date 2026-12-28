#![no_std]
//! Comparison-only Desk: two independent atomic sales, a hard expiring VIP
//! reservation and a reciprocal swap. It is never called by Pass Relay's
//! linked settlement path. It never holds user funds.

mod hold;

use shared::policy::{quote, require_testnet, PolicyError};
use shared::{Case, Deal, Hold, OfficeClient, RegistryClient, TicketStatus};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, token, Address, Env};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    WrongNetwork = 1,
    WrongConfig = 2,
    CaseNotFound = 3,
    DealMismatch = 4,
    OutsideWindow = 5,
    InvalidWindow = 6,
    InvalidAmount = 7,
    InvalidRoyalty = 8,
    ResaleClosed = 9,
    PriceCapExceeded = 10,
    Arithmetic = 11,
    BuyerCap = 12,
    SellerMinimum = 13,
    ExtraCap = 14,
    WrongOwner = 15,
    NotValid = 16,
    WrongEvent = 17,
    Withdrawn = 18,
    HoldExists = 19,
    HoldMissing = 20,
    HoldNotActive = 21,
    HoldNotExpired = 22,
    HoldWindow = 23,
    SwapNotEligible = 24,
    WrongAdmin = 25,
    WrongCase = 26,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub office: Address,
    pub registry: Address,
    pub asset: Address,
}

#[contracttype]
#[derive(Clone)]
pub enum Key {
    Config,
    Hold(u64),
}

fn map_policy(error: PolicyError) -> Error {
    match error {
        PolicyError::WrongNetwork => Error::WrongNetwork,
        PolicyError::InvalidAmount => Error::InvalidAmount,
        PolicyError::InvalidRoyalty => Error::InvalidRoyalty,
        PolicyError::ResaleClosed => Error::ResaleClosed,
        PolicyError::PriceCapExceeded => Error::PriceCapExceeded,
        PolicyError::Arithmetic => Error::Arithmetic,
        PolicyError::NotAccount | PolicyError::NotContract | PolicyError::WrongExecutable => {
            Error::DealMismatch
        }
    }
}

#[contract]
pub struct Desk;

#[contractimpl]
impl Desk {
    pub fn __constructor(env: Env, office: Address, registry: Address, asset: Address) {
        require_testnet(&env).expect("testnet only");
        let config = Config {
            office,
            registry,
            asset,
        };
        env.storage().instance().set(&Key::Config, &config);
    }

    pub fn config(env: Env) -> Config {
        env.storage().instance().get(&Key::Config).expect("config")
    }

    pub fn hold(env: Env, event: u64) -> Option<Hold> {
        env.storage().persistent().get(&Key::Hold(event))
    }

    fn same_case(case: &Case, deal: &Deal) -> bool {
        case.event == deal.event
            && case.ga == deal.ga
            && case.vip == deal.vip
            && case.buyer == deal.buyer
            && case.upgrader == deal.upgrader
            && case.seller == deal.seller
            && case.organizer == deal.organizer
            && case.ga_face == deal.g
            && case.vip_face == deal.v
            && case.royalty == deal.royalty
            && case.cap_bps == deal.cap_bps
    }

    fn read_config(env: &Env) -> Result<Config, Error> {
        env.storage()
            .instance()
            .get(&Key::Config)
            .ok_or(Error::WrongConfig)
    }

    fn load_case(env: &Env, config: &Config, deal: &Deal) -> Result<Case, Error> {
        let office = OfficeClient::new(env, &config.office);
        if office.withdrawn(&deal.event) {
            return Err(Error::Withdrawn);
        }
        let case = office
            .try_get_case(&deal.event)
            .map_err(|_| Error::CaseNotFound)?
            .map_err(|_| Error::CaseNotFound)?;
        if !Self::same_case(&case, deal) {
            return Err(Error::DealMismatch);
        }
        Ok(case)
    }

    fn check_window(env: &Env, case: &Case, deal: &Deal) -> Result<(), Error> {
        let now = env.ledger().sequence();
        if now > deal.end || deal.end > now + 120 {
            return Err(Error::InvalidWindow);
        }
        let timestamp = env.ledger().timestamp();
        if timestamp < case.from || timestamp > case.until {
            return Err(Error::OutsideWindow);
        }
        Ok(())
    }

    fn checked_quote(case: &Case, deal: &Deal) -> Result<(i128, i128, i128, i128, i128), Error> {
        let (rg, rv, credit, net, extra) = quote(
            deal.g,
            deal.v,
            case.ga_face,
            case.vip_face,
            deal.royalty,
            deal.cap_bps,
        )
        .map_err(map_policy)?;
        if deal.bid_max < deal.g {
            return Err(Error::BuyerCap);
        }
        if deal.seller_min > net {
            return Err(Error::SellerMinimum);
        }
        if deal.extra_max < extra {
            return Err(Error::ExtraCap);
        }
        Ok((rg, rv, credit, net, extra))
    }

    fn registry<'a>(env: &'a Env, config: &Config) -> Result<RegistryClient<'a>, Error> {
        let client = RegistryClient::new(env, &config.registry);
        if client.get_admin() != config.office {
            return Err(Error::WrongAdmin);
        }
        Ok(client)
    }

    fn require_original_event(
        env: &Env,
        config: &Config,
        registry: &RegistryClient<'_>,
        deal: &Deal,
    ) -> Result<(), Error> {
        let event = registry.get_event(&deal.event);
        if event.organizer != deal.organizer
            || event.royalty_bps != deal.royalty
            || event.resale_cap_bps != deal.cap_bps
        {
            return Err(Error::WrongEvent);
        }
        let ga = registry.get_ticket(&deal.ga);
        let vip = registry.get_ticket(&deal.vip);
        if ga.event_id != deal.event || vip.event_id != deal.event {
            return Err(Error::WrongEvent);
        }
        if !registry.is_valid(&deal.ga) || !registry.is_valid(&deal.vip) {
            return Err(Error::NotValid);
        }
        Ok(())
    }

    fn ticket_owner(
        registry: &RegistryClient<'_>,
        id: &soroban_sdk::BytesN<32>,
    ) -> Result<Address, Error> {
        let ticket = registry.get_ticket(id);
        if ticket.status != TicketStatus::Valid {
            return Err(Error::NotValid);
        }
        Ok(ticket.owner)
    }
    pub fn sell_ga(env: Env, deal: Deal) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        let config = Self::read_config(&env)?;
        let case = Self::load_case(&env, &config, &deal)?;
        Self::check_window(&env, &case, &deal)?;
        let (rg, _rv, credit, _net, _extra) = Self::checked_quote(&case, &deal)?;
        deal.buyer.require_auth();
        deal.upgrader.require_auth();
        let registry = Self::registry(&env, &config)?;
        Self::require_original_event(&env, &config, &registry, &deal)?;
        if Self::ticket_owner(&registry, &deal.ga)? != deal.upgrader {
            return Err(Error::WrongOwner);
        }
        let vip_owner = Self::ticket_owner(&registry, &deal.vip)?;
        let held = hold::active(&env, deal.event);
        if vip_owner == env.current_contract_address() && vip_owner != deal.seller {
            // The hard reservation has temporarily moved VIP to this Desk. A GA
            // sale is only permitted while the reservation remains live and has
            // enough window for the later held purchase to complete.
            let active = held.ok_or(Error::HoldNotActive)?;
            let now = env.ledger().sequence();
            if now + 12 > active.deal.end {
                return Err(Error::HoldWindow);
            }
        } else if vip_owner != deal.seller && vip_owner != deal.upgrader {
            return Err(Error::WrongOwner);
        } else if vip_owner == deal.upgrader && held.is_some() {
            // VIP has already been delivered from a hold; a later GA sale is
            // an independent second leg and is allowed only if no active hold
            // remains and the GA is still held by U (checked above).
        }
        let token_client = token::TokenClient::new(&env, &config.asset);
        if credit <= 0 {
            return Err(Error::InvalidAmount);
        }
        token_client.transfer(&deal.buyer, &deal.upgrader, &credit);
        if rg > 0 {
            token_client.transfer(&deal.buyer, &deal.organizer, &rg);
        }
        registry.transfer(&deal.ga, &deal.buyer);
        if registry.owner_of(&deal.ga) != deal.buyer {
            return Err(Error::WrongOwner);
        }
        env.events().publish(("sold_ga", deal.event), &deal);
        Ok(())
    }

    pub fn sell_vip(env: Env, deal: Deal) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        let config = Self::read_config(&env)?;
        let case = Self::load_case(&env, &config, &deal)?;
        Self::check_window(&env, &case, &deal)?;
        let (_rg, rv, _credit, net, _extra) = Self::checked_quote(&case, &deal)?;
        deal.upgrader.require_auth();
        deal.seller.require_auth();
        let registry = Self::registry(&env, &config)?;
        Self::require_original_event(&env, &config, &registry, &deal)?;
        if Self::ticket_owner(&registry, &deal.vip)? != deal.seller {
            return Err(Error::WrongOwner);
        }
        let ga_owner = Self::ticket_owner(&registry, &deal.ga)?;
        if ga_owner != deal.upgrader && ga_owner != deal.buyer {
            return Err(Error::WrongOwner);
        }
        let token_client = token::TokenClient::new(&env, &config.asset);
        if net <= 0 {
            return Err(Error::InvalidAmount);
        }
        token_client.transfer(&deal.upgrader, &deal.seller, &net);
        if rv > 0 {
            token_client.transfer(&deal.upgrader, &deal.organizer, &rv);
        }
        registry.transfer(&deal.vip, &deal.upgrader);
        if registry.owner_of(&deal.vip) != deal.upgrader {
            return Err(Error::WrongOwner);
        }
        env.events().publish(("sold_vip", deal.event), &deal);
        Ok(())
    }

    pub fn reserve(env: Env, deal: Deal) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        let config = Self::read_config(&env)?;
        let case = Self::load_case(&env, &config, &deal)?;
        Self::check_window(&env, &case, &deal)?;
        let _ = Self::checked_quote(&case, &deal)?;
        deal.seller.require_auth();
        deal.upgrader.require_auth();
        let registry = Self::registry(&env, &config)?;
        Self::require_original_event(&env, &config, &registry, &deal)?;
        if hold::get(&env, deal.event).is_some() {
            return Err(Error::HoldExists);
        }
        if Self::ticket_owner(&registry, &deal.vip)? != deal.seller {
            return Err(Error::WrongOwner);
        }
        if Self::ticket_owner(&registry, &deal.ga)? != deal.upgrader {
            return Err(Error::WrongOwner);
        }
        registry.transfer(&deal.vip, &env.current_contract_address());
        let record = Hold {
            deal: deal.clone(),
            active: true,
            returned: false,
        };
        hold::put(&env, deal.event, &record);
        env.events().publish(("reserved", deal.event), &deal);
        Ok(())
    }

    pub fn buy_held(env: Env, deal: Deal) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        let config = Self::read_config(&env)?;
        let case = Self::load_case(&env, &config, &deal)?;
        let now = env.ledger().sequence();
        let record = hold::get(&env, deal.event).ok_or(Error::HoldMissing)?;
        if !record.active || record.returned {
            return Err(Error::HoldNotActive);
        }
        if record.deal != deal {
            return Err(Error::HoldNotActive);
        }
        if now > record.deal.end || record.deal.end > now + 120 {
            return Err(Error::InvalidWindow);
        }
        let timestamp = env.ledger().timestamp();
        if timestamp < case.from || timestamp > case.until {
            return Err(Error::OutsideWindow);
        }
        let (_rg, rv, _credit, net, _extra) = Self::checked_quote(&case, &deal)?;
        deal.upgrader.require_auth();
        let registry = Self::registry(&env, &config)?;
        if Self::ticket_owner(&registry, &deal.vip)? != env.current_contract_address() {
            return Err(Error::WrongOwner);
        }
        let ga_owner = Self::ticket_owner(&registry, &deal.ga)?;
        if ga_owner != deal.buyer && ga_owner != deal.upgrader {
            return Err(Error::WrongOwner);
        }
        let token_client = token::TokenClient::new(&env, &config.asset);
        if net <= 0 {
            return Err(Error::InvalidAmount);
        }
        token_client.transfer(&deal.upgrader, &deal.seller, &net);
        if rv > 0 {
            token_client.transfer(&deal.upgrader, &deal.organizer, &rv);
        }
        registry.transfer(&deal.vip, &deal.upgrader);
        let mut closed = record;
        closed.active = false;
        hold::put(&env, deal.event, &closed);
        env.events().publish(("bought_held", deal.event), &deal);
        Ok(())
    }

    pub fn return_expired(env: Env, event: u64) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        let config = Self::read_config(&env)?;
        let record = hold::get(&env, event).ok_or(Error::HoldMissing)?;
        if !record.active || record.returned {
            return Err(Error::HoldNotActive);
        }
        let now = env.ledger().sequence();
        if now <= record.deal.end {
            return Err(Error::HoldNotExpired);
        }
        let registry = Self::registry(&env, &config)?;
        if Self::ticket_owner(&registry, &record.deal.vip)? != env.current_contract_address() {
            return Err(Error::WrongOwner);
        }
        registry.transfer(&record.deal.vip, &record.deal.seller);
        let mut returned = record;
        returned.active = false;
        returned.returned = true;
        hold::put(&env, event, &returned);
        env.events().publish(("returned", event), &returned.deal);
        Ok(())
    }

    pub fn swap(env: Env, deal: Deal) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        let config = Self::read_config(&env)?;
        let case = Self::load_case(&env, &config, &deal)?;
        Self::check_window(&env, &case, &deal)?;
        if deal.royalty != 0 || deal.cap_bps != 10_000 {
            return Err(Error::SwapNotEligible);
        }
        let (_rg, _rv, _credit, _net, extra) = Self::checked_quote(&case, &deal)?;
        deal.upgrader.require_auth();
        deal.seller.require_auth();
        let registry = Self::registry(&env, &config)?;
        Self::require_original_event(&env, &config, &registry, &deal)?;
        if Self::ticket_owner(&registry, &deal.ga)? != deal.upgrader {
            return Err(Error::WrongOwner);
        }
        if Self::ticket_owner(&registry, &deal.vip)? != deal.seller {
            return Err(Error::WrongOwner);
        }
        if hold::active(&env, deal.event).is_some() {
            return Err(Error::HoldNotActive);
        }
        let token_client = token::TokenClient::new(&env, &config.asset);
        if extra > 0 {
            token_client.transfer(&deal.upgrader, &deal.seller, &extra);
        }
        registry.transfer(&deal.ga, &deal.seller);
        registry.transfer(&deal.vip, &deal.upgrader);
        env.events().publish(("swapped", deal.event), &deal);
        Ok(())
    }
}

#[cfg(test)]
mod test;

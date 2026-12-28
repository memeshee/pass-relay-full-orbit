#![no_std]
//! Pass Relay settles one exact linked exchange of two existing issuer rights and
//! the corresponding native test-asset transfers in a single invocation.
//! It has no admin, no minting power and no per-leg public entry points.

use shared::policy::{
    extend_instance, extend_key, is_sac, is_wasm, quote, require_testnet, PolicyError,
    REGISTRY_HASH,
};
use shared::{Case, Deal, OfficeClient, Receipt, RegistryClient, TicketStatus};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, token, Address, Env};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    WrongNetwork = 1,
    WrongOffice = 2,
    WrongRegistry = 3,
    WrongAdmin = 4,
    WrongAsset = 5,
    AlreadyUsed = 6,
    Withdrawn = 7,
    CaseNotFound = 8,
    DealMismatch = 9,
    OutsideWindow = 10,
    InvalidWindow = 11,
    InvalidAmount = 12,
    InvalidRoyalty = 13,
    ResaleClosed = 14,
    PriceCapExceeded = 15,
    Arithmetic = 16,
    BuyerCap = 17,
    SellerMinimum = 18,
    ExtraCap = 19,
    WrongOwner = 20,
    NotValid = 21,
    WrongEvent = 22,
    InconsistentAfter = 23,
    Identity = 24,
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
enum Key {
    Config,
    Receipt(u64),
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
pub struct Relay;

#[contractimpl]
impl Relay {
    pub fn __constructor(env: Env, office: Address, registry: Address, asset: Address) {
        require_testnet(&env).expect("testnet only");
        let hash = soroban_sdk::BytesN::from_array(&env, &REGISTRY_HASH);
        assert!(is_wasm(&registry, &hash), "wrong registry code");
        assert!(
            matches!(office.executable(), Some(soroban_sdk::Executable::Wasm(_))),
            "office must be a wasm contract"
        );
        assert!(is_sac(&asset), "asset must be a Stellar Asset Contract");
        let office_client = OfficeClient::new(&env, &office);
        assert!(
            office_client.registry() == registry,
            "office not bound to registry"
        );
        let registry_client = RegistryClient::new(&env, &registry);
        assert!(
            registry_client.get_admin() == office,
            "registry admin mismatch"
        );
        let config = Config {
            office,
            registry,
            asset,
        };
        env.storage().instance().set(&Key::Config, &config);
        extend_instance(&env);
    }

    pub fn config(env: Env) -> Config {
        env.storage().instance().get(&Key::Config).expect("config")
    }

    pub fn receipt(env: Env, event: u64) -> Option<Receipt> {
        env.storage().persistent().get(&Key::Receipt(event))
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

    pub fn settle(env: Env, deal: Deal) -> Result<Receipt, Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        let config: Config = env
            .storage()
            .instance()
            .get(&Key::Config)
            .ok_or(Error::WrongOffice)?;

        // A completed edition can never settle again, regardless of fresh signatures.
        let receipt_key = Key::Receipt(deal.event);
        if env.storage().persistent().has(&receipt_key) {
            return Err(Error::AlreadyUsed);
        }

        let office = OfficeClient::new(&env, &config.office);
        if office.withdrawn(&deal.event) {
            return Err(Error::Withdrawn);
        }
        let case = office
            .try_get_case(&deal.event)
            .map_err(|_| Error::CaseNotFound)?
            .map_err(|_| Error::CaseNotFound)?;
        if !Self::same_case(&case, &deal) {
            return Err(Error::DealMismatch);
        }

        let now = env.ledger().sequence();
        if now > deal.end || deal.end > now + 120 {
            return Err(Error::InvalidWindow);
        }
        let timestamp = env.ledger().timestamp();
        if timestamp < case.from || timestamp > case.until {
            return Err(Error::OutsideWindow);
        }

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

        // Each participant authorizes the complete deal, not just one payment or transfer.
        deal.buyer.require_auth();
        deal.upgrader.require_auth();
        deal.seller.require_auth();

        let registry = RegistryClient::new(&env, &config.registry);
        if registry.get_admin() != config.office {
            return Err(Error::WrongAdmin);
        }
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
        if ga.status != TicketStatus::Valid || vip.status != TicketStatus::Valid {
            return Err(Error::NotValid);
        }
        if ga.owner != deal.upgrader || vip.owner != deal.seller {
            return Err(Error::WrongOwner);
        }
        if !registry.is_valid(&deal.ga) || !registry.is_valid(&deal.vip) {
            return Err(Error::NotValid);
        }

        // Native test-asset transfers follow directly from the two sales' proceeds.
        // B's GA sale funds part of the VIP purchase. U only pays the shortfall.
        let token_client = token::TokenClient::new(&env, &config.asset);
        if credit <= 0 || net < credit || extra < 0 {
            return Err(Error::InvalidAmount);
        }
        token_client.transfer(&deal.buyer, &deal.seller, &credit);
        if rg > 0 {
            token_client.transfer(&deal.buyer, &deal.organizer, &rg);
        }
        let shortfall = net.checked_sub(credit).ok_or(Error::Arithmetic)?;
        if shortfall > 0 {
            token_client.transfer(&deal.upgrader, &deal.seller, &shortfall);
        }
        if rv > 0 {
            token_client.transfer(&deal.upgrader, &deal.organizer, &rv);
        }

        // Both existing rights move. No tickets are created in settlement.
        registry.transfer(&deal.ga, &deal.buyer);
        registry.transfer(&deal.vip, &deal.upgrader);

        // Verify the observable postconditions before committing the durable receipt.
        if registry.owner_of(&deal.ga) != deal.buyer
            || registry.owner_of(&deal.vip) != deal.upgrader
            || registry.get_ticket(&deal.ga).status != TicketStatus::Valid
            || registry.get_ticket(&deal.vip).status != TicketStatus::Valid
        {
            return Err(Error::InconsistentAfter);
        }

        let receipt = Receipt {
            deal,
            rg,
            rv,
            credit,
            net,
            extra,
            ledger: now,
            timestamp,
        };
        env.storage().persistent().set(&receipt_key, &receipt);
        extend_key(&env, &receipt_key);
        extend_instance(&env);
        env.events()
            .publish(("settled", receipt.deal.event), &receipt);
        Ok(receipt)
    }
}

#[cfg(test)]
mod test;

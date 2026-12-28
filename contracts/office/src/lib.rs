#![no_std]
//! Office is the fictional issuer and check-in authority for Quarry Weekender.
//! It mints exactly two existing rights per fresh edition and can never reassign them.

use shared::policy::{
    extend_instance, extend_key, is_account, is_wasm, quote, require_testnet, DAY_SECONDS,
    REGISTRY_HASH,
};
use shared::{Case, RegistryClient, Ticket, TicketStatus};
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, String};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    WrongNetwork = 1,
    AlreadyBound = 2,
    NotBound = 3,
    WrongRegistry = 4,
    WrongAdmin = 5,
    Unauthorized = 6,
    DuplicateActor = 7,
    NotAccount = 8,
    InvalidProfile = 9,
    CaseExists = 10,
    CaseNotFound = 11,
    AlreadyWithdrawn = 12,
    WrongOwner = 13,
    NotValid = 14,
    OutsideWindow = 15,
    WrongTicket = 16,
    Registry = 17,
    InvalidIdentity = 18,
    Arithmetic = 19,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum Key {
    Root,
    Registry,
    Bound,
    Case(u64),
    Withdrawal(u64),
}

#[contract]
pub struct Office;

fn check_registry<'a>(env: &'a Env, registry: &Address) -> Result<RegistryClient<'a>, Error> {
    if !is_wasm(registry, &BytesN::from_array(env, &REGISTRY_HASH)) {
        return Err(Error::WrongRegistry);
    }
    Ok(RegistryClient::new(env, registry))
}

#[contractimpl]
impl Office {
    pub fn __constructor(env: Env, root: Address) {
        if !is_account(&root) {
            panic!("root must be a G address");
        }
        env.storage().instance().set(&Key::Root, &root);
        env.storage().instance().set(&Key::Bound, &false);
        extend_instance(&env);
    }

    pub fn bind(env: Env, registry: Address) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        if env.storage().instance().get::<_, bool>(&Key::Bound).unwrap_or(false) {
            return Err(Error::AlreadyBound);
        }
        let root: Address = env
            .storage()
            .instance()
            .get(&Key::Root)
            .ok_or(Error::NotBound)?;
        root.require_auth();
        let client = check_registry(&env, &registry)?;
        let admin = client.get_admin();
        if admin != env.current_contract_address() {
            return Err(Error::WrongAdmin);
        }
        env.storage().instance().set(&Key::Registry, &registry);
        env.storage().instance().set(&Key::Bound, &true);
        env.storage().instance().remove(&Key::Root);
        extend_instance(&env);
        env.events().publish(("bound",), registry);
        Ok(())
    }

    pub fn registry(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Registry)
            .expect("not bound")
    }

    pub fn get_case(env: Env, event: u64) -> Case {
        env.storage()
            .persistent()
            .get(&Key::Case(event))
            .expect("case not found")
    }

    pub fn withdrawn(env: Env, event: u64) -> bool {
        env.storage()
            .persistent()
            .get(&Key::Withdrawal(event))
            .unwrap_or(false)
    }

    fn profile(profile: u32, now: u64) -> Result<(i128, i128, u32, u32, u64), Error> {
        // All amounts are native test units at seven decimal places. No fiat conversion.
        let unit: i128 = 10_000_000;
        match profile {
            0 => Ok((40 * unit, 100 * unit, 0, 10_000, now)),
            1 => Ok((40 * unit, 100 * unit, 500, 10_000, now)),
            2 => Ok((500 * unit, 1_475 * unit, 0, 10_000, now)),
            3 => Ok((40 * unit, 100 * unit, 0, 0, now)),
            4 => Ok((40 * unit, 100 * unit, 0, 10_000, now + 3_600)),
            _ => Err(Error::InvalidProfile),
        }
    }

    pub fn issue(
        env: Env,
        host: Address,
        buyer: Address,
        upgrader: Address,
        seller: Address,
        organizer: Address,
        profile: u32,
    ) -> Result<Case, Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        if !env.storage().instance().get::<_, bool>(&Key::Bound).unwrap_or(false) {
            return Err(Error::NotBound);
        }
        if !is_account(&host) {
            return Err(Error::NotAccount);
        }
        host.require_auth();
        let actors = [
            &host, &buyer, &upgrader, &seller, &organizer,
        ];
        for (i, actor) in actors.iter().enumerate() {
            if !is_account(actor) {
                return Err(Error::NotAccount);
            }
            for other in actors.iter().skip(i + 1) {
                if actor == other {
                    return Err(Error::DuplicateActor);
                }
            }
        }

        // IDs bind the edition to a fresh funding address supplied by the caller.
        // The host signature above commits to this identity and all roles.
        let host_xdr = host.clone().to_xdr(&env);
        let h = env.crypto().sha256(&host_xdr).to_array();
        let event = u64::from_be_bytes([
            h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7],
        ]);
        if event == 0 {
            return Err(Error::InvalidIdentity);
        }
        let ga: BytesN<32> = env.crypto().sha256(&(host.clone(), 0u32).to_xdr(&env)).into();
        let vip: BytesN<32> = env.crypto().sha256(&(host.clone(), 1u32).to_xdr(&env)).into();
        if ga.to_array() == vip.to_array() {
            return Err(Error::InvalidIdentity);
        }
        let event_key = Key::Case(event);
        if env.storage().persistent().has(&event_key) {
            return Err(Error::CaseExists);
        }

        let now = env.ledger().timestamp();
        let (ga_face, vip_face, royalty, cap_bps, from) = Self::profile(profile, now)?;
        let until = now.checked_add(DAY_SECONDS).ok_or(Error::Arithmetic)?;
        // Verify the issuer itself can represent these prices under the chosen policy.
        quote(ga_face, vip_face, ga_face, vip_face, royalty, cap_bps)
            .map_err(|_| Error::InvalidProfile)?;

        let registry: Address = env
            .storage()
            .instance()
            .get(&Key::Registry)
            .ok_or(Error::NotBound)?;
        let client = RegistryClient::new(&env, &registry);
        let metadata = String::from_str(&env, "urn:pass-relay:quarry:v1");
        client.create_event(&event, &organizer, &royalty, &cap_bps, &metadata);
        client.mint_ticket(
            &ga,
            &event,
            &upgrader,
            &String::from_str(&env, "GA-01"),
            &ga_face,
            &from,
            &until,
        );
        client.mint_ticket(
            &vip,
            &event,
            &seller,
            &String::from_str(&env, "VIP-01"),
            &vip_face,
            &from,
            &until,
        );

        let case = Case {
            event,
            ga: ga.clone(),
            vip: vip.clone(),
            host,
            buyer,
            upgrader,
            seller,
            organizer,
            profile,
            ga_face,
            vip_face,
            royalty,
            cap_bps,
            from,
            until,
        };
        env.storage().persistent().set(&event_key, &case);
        extend_key(&env, &event_key);
        extend_instance(&env);
        env.events().publish(("issued", event), (ga, vip, profile));
        Ok(case)
    }

    fn owned(case: &Case, env: &Env, ticket: &BytesN<32>) -> Result<(Ticket, bool), Error> {
        let registry: Address = env
            .storage()
            .instance()
            .get(&Key::Registry)
            .ok_or(Error::NotBound)?;
        let client = RegistryClient::new(env, &registry);
        let is_ga = ticket == &case.ga;
        let is_vip = ticket == &case.vip;
        if !is_ga && !is_vip {
            return Err(Error::WrongTicket);
        }
        let record = client
            .try_get_ticket(ticket)
            .map_err(|_| Error::Registry)?
            .map_err(|_| Error::Registry)?;
        Ok((record, is_ga))
    }

    fn is_eligible(env: &Env, case: &Case, ticket: &BytesN<32>, holder: &Address) -> bool {
        let Ok((record, _)) = Self::owned(case, env, ticket) else {
            return false;
        };
        let now = env.ledger().timestamp();
        let registry: Address = match env.storage().instance().get(&Key::Registry) {
            Some(address) => address,
            None => return false,
        };
        let client = RegistryClient::new(env, &registry);
        record.status == TicketStatus::Valid
            && record.owner == *holder
            && now >= case.from
            && now <= case.until
            && client.is_valid(ticket)
    }

    pub fn eligible(env: Env, event: u64, ticket: BytesN<32>, holder: Address) -> bool {
        let Some(case) = env
            .storage()
            .persistent()
            .get::<_, Case>(&Key::Case(event))
        else {
            return false;
        };
        Self::is_eligible(&env, &case, &ticket, &holder)
    }

    pub fn admit(env: Env, event: u64, ticket: BytesN<32>, holder: Address) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        holder.require_auth();
        let key = Key::Case(event);
        let case: Case = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::CaseNotFound)?;
        if !Self::is_eligible(&env, &case, &ticket, &holder) {
            return Err(Error::NotValid);
        }
        let registry: Address = env
            .storage()
            .instance()
            .get(&Key::Registry)
            .ok_or(Error::NotBound)?;
        let client = RegistryClient::new(&env, &registry);
        client.check_in(&ticket);
        extend_key(&env, &key);
        extend_instance(&env);
        env.events().publish(("admitted", event), (ticket, holder));
        Ok(())
    }

    pub fn withdraw(env: Env, event: u64) -> Result<(), Error> {
        require_testnet(&env).map_err(|_| Error::WrongNetwork)?;
        let key = Key::Case(event);
        let case: Case = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::CaseNotFound)?;
        case.seller.require_auth();
        if Self::withdrawn(env.clone(), event) {
            return Err(Error::AlreadyWithdrawn);
        }
        let (record, is_ga) = Self::owned(&case, &env, &case.vip)?;
        if is_ga || record.owner != case.seller {
            return Err(Error::WrongOwner);
        }
        if record.status != TicketStatus::Valid {
            return Err(Error::NotValid);
        }
        let marker = Key::Withdrawal(event);
        env.storage().persistent().set(&marker, &true);
        extend_key(&env, &marker);
        extend_key(&env, &key);
        extend_instance(&env);
        env.events().publish(("withdrawn", event), case.seller);
        Ok(())
    }
}

#[cfg(test)]
mod test;

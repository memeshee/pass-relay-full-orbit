#![no_std]
//! Shared public types, the pinned third-party registry interface, and policy checks.

pub mod policy;
pub mod registry;

pub use registry::{
    Client as RegistryClient, Error as RegistryError, EventInfo, Ticket, TicketStatus,
};

use soroban_sdk::{contractclient, contracttype, Address, BytesN, Env};

/// Immutable fictional edition created by the issuer. All amounts are atomic units.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Case {
    pub event: u64,
    pub ga: BytesN<32>,
    pub vip: BytesN<32>,
    pub host: Address,
    pub buyer: Address,
    pub upgrader: Address,
    pub seller: Address,
    pub organizer: Address,
    pub profile: u32,
    pub ga_face: i128,
    pub vip_face: i128,
    pub royalty: u32,
    pub cap_bps: u32,
    pub from: u64,
    pub until: u64,
}

/// Complete terms authorized by all three participants. `end` is an inclusive ledger sequence.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deal {
    pub event: u64,
    pub ga: BytesN<32>,
    pub vip: BytesN<32>,
    pub buyer: Address,
    pub upgrader: Address,
    pub seller: Address,
    pub organizer: Address,
    pub g: i128,
    pub v: i128,
    pub bid_max: i128,
    pub extra_max: i128,
    pub seller_min: i128,
    pub royalty: u32,
    pub cap_bps: u32,
    pub end: u32,
}

/// Durable proof of one settled linked exchange, stored by the Relay contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub deal: Deal,
    pub rg: i128,
    pub rv: i128,
    pub credit: i128,
    pub net: i128,
    pub extra: i128,
    pub ledger: u32,
    pub timestamp: u64,
}

/// Comparison-only reservation of one VIP right. The Desk never holds user funds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Hold {
    pub deal: Deal,
    pub active: bool,
    pub returned: bool,
}

#[contractclient(name = "OfficeClient")]
pub trait OfficeInterface {
    fn registry(env: Env) -> Address;
    fn bind(env: Env, registry: Address);
    fn issue(
        env: Env,
        host: Address,
        buyer: Address,
        upgrader: Address,
        seller: Address,
        organizer: Address,
        profile: u32,
    ) -> Case;
    fn get_case(env: Env, event: u64) -> Case;
    fn withdrawn(env: Env, event: u64) -> bool;
    fn eligible(env: Env, event: u64, ticket: BytesN<32>, holder: Address) -> bool;
    fn admit(env: Env, event: u64, ticket: BytesN<32>, holder: Address);
    fn withdraw(env: Env, event: u64);
}

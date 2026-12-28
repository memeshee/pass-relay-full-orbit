//! Pure policy helpers shared by Office, Relay and the comparison Desk.
use soroban_sdk::address_payload::AddressPayload;
use soroban_sdk::{contracterror, Address, BytesN, Env, Executable};

pub const THRESHOLD: u32 = 120_960;
pub const TARGET: u32 = 1_036_800;
pub const BPS_DENOMINATOR: u32 = 10_000;
pub const DAY_SECONDS: u64 = 604_800;

pub const REGISTRY_HASH: [u8; 32] = [
    0x85, 0xe0, 0x01, 0xa3, 0x4f, 0x3f, 0x0a, 0xcc, 0x8f, 0x93, 0x00, 0x7a, 0x2e, 0x89, 0x45, 0xb2,
    0x6b, 0xed, 0xb5, 0xf1, 0x9d, 0x0b, 0x36, 0x62, 0xb7, 0x82, 0xed, 0x9c, 0xb3, 0x50, 0xac, 0xac,
];

pub const TESTNET_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44,
    0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum PolicyError {
    WrongNetwork = 1,
    NotAccount = 2,
    NotContract = 3,
    WrongExecutable = 4,
    InvalidAmount = 5,
    InvalidRoyalty = 6,
    ResaleClosed = 7,
    PriceCapExceeded = 8,
    Arithmetic = 9,
}

pub fn require_testnet(env: &Env) -> Result<(), PolicyError> {
    if env.ledger().network_id().to_array() != TESTNET_ID {
        return Err(PolicyError::WrongNetwork);
    }
    Ok(())
}

pub fn is_account(address: &Address) -> bool {
    matches!(
        address.to_payload(),
        Some(AddressPayload::AccountIdPublicKeyEd25519(_))
    )
}

pub fn is_wasm(address: &Address, hash: &BytesN<32>) -> bool {
    match address.executable() {
        Some(Executable::Wasm(actual)) => actual.to_array() == hash.to_array(),
        _ => false,
    }
}

pub fn is_sac(address: &Address) -> bool {
    matches!(address.executable(), Some(Executable::StellarAsset))
}

pub fn extend_instance(env: &Env) {
    env.storage().instance().extend_ttl(THRESHOLD, TARGET);
}

pub fn extend_key<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
    env.storage()
        .persistent()
        .extend_ttl(key, THRESHOLD, TARGET);
}

/// Exact, checked seller-side royalties for a linked exchange.
/// Returns (ga_royalty, vip_royalty, ga_credit, seller_net, extra).
pub fn quote(
    g: i128,
    v: i128,
    ga_face: i128,
    vip_face: i128,
    royalty: u32,
    cap_bps: u32,
) -> Result<(i128, i128, i128, i128, i128), PolicyError> {
    if g <= 0 || v <= g || ga_face != g || vip_face != v {
        return Err(PolicyError::InvalidAmount);
    }
    if royalty > BPS_DENOMINATOR {
        return Err(PolicyError::InvalidRoyalty);
    }
    if cap_bps == 0 {
        return Err(PolicyError::ResaleClosed);
    }
    if cap_bps > BPS_DENOMINATOR {
        return Err(PolicyError::PriceCapExceeded);
    }
    let denom = i128::from(BPS_DENOMINATOR);
    let gross = g.checked_mul(denom).ok_or(PolicyError::Arithmetic)?;
    let gross_vip = v.checked_mul(denom).ok_or(PolicyError::Arithmetic)?;
    let cap_ga = g
        .checked_mul(i128::from(cap_bps))
        .ok_or(PolicyError::Arithmetic)?;
    let cap_vip = v
        .checked_mul(i128::from(cap_bps))
        .ok_or(PolicyError::Arithmetic)?;
    if gross > cap_ga || gross_vip > cap_vip {
        return Err(PolicyError::PriceCapExceeded);
    }
    let rg = g
        .checked_mul(i128::from(royalty))
        .ok_or(PolicyError::Arithmetic)?
        / denom;
    let rv = v
        .checked_mul(i128::from(royalty))
        .ok_or(PolicyError::Arithmetic)?
        / denom;
    let credit = g.checked_sub(rg).ok_or(PolicyError::Arithmetic)?;
    let net = v.checked_sub(rv).ok_or(PolicyError::Arithmetic)?;
    let extra = v.checked_sub(credit).ok_or(PolicyError::Arithmetic)?;
    if credit <= 0 || net < credit || extra < 0 {
        return Err(PolicyError::InvalidAmount);
    }
    Ok((rg, rv, credit, net, extra))
}

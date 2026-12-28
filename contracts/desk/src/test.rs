extern crate std;
use super::*;
use shared::policy::TESTNET_ID;
use shared::{OfficeClient, RegistryClient};
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::{token, Env, String};

const G_KEYS: [&str; 8] = [
    "GA6G2UTCTBVCP3P5TLCDK35I2UOF6QCYINAKNBRKYEBI42L44TZ362MY",
    "GBOTNIX6AQWWDJEFQEXL322FXPEC2HGMTCDKQFWRH4PIDNLOYUSSM54B",
    "GAU4XAQDU7AIYEO5DYRWS7TPJNARZAGWRY3S2GYWYQ6BCWTQHLTLYSAK",
    "GDTT27KMECPTY5JAFORPTJICBFDCMTNNP46UJWPSHBNZ3GHS4FIVYSFJ",
    "GB5J45DK5DGMNWYST4IMZ7QDJPX4NDNRQXQDGFIG2NVNE7R3QYXGVOCA",
    "GBI523XT6LAL3IOS4CURLISQV5C7FTIEDYBR52VQVDZZHOPO56QMXV3Z",
    "GCRZOWYVVU4GGPH6ET3TB4KUNABX6DY4NDNBYESX2IGITBFHUVRE2FBR",
    "GAXKCM5QN2MHKIWRHTMZA6W3T4545BMKRSIH73J7IEDNT4FWZD6ATSF2",
];

fn g(env: &Env, key: &str) -> Address {
    Address::from_string(&String::from_str(env, key))
}

fn prepare_account(env: &Env, address: &Address, asset: &soroban_sdk::xdr::Asset) {
    use soroban_sdk::xdr;
    use std::rc::Rc;
    let sc: xdr::ScAddress = address.try_into().unwrap();
    let xdr::ScAddress::Account(account_id) = sc else {
        panic!("expected G account")
    };
    let account_key = xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
        account_id: account_id.clone(),
    });
    let account = xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id: account_id.clone(),
            balance: 10_000_000_000,
            flags: 0,
            home_domain: Default::default(),
            inflation_dest: None,
            num_sub_entries: 1,
            seq_num: xdr::SequenceNumber(0),
            thresholds: xdr::Thresholds([1; 4]),
            signers: xdr::VecM::default(),
            ext: xdr::AccountEntryExt::V0,
        }),
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    };
    env.host()
        .add_ledger_entry(&Rc::new(account_key), &Rc::new(account), None)
        .unwrap();
    let trust_asset = match asset.clone() {
        xdr::Asset::Native => xdr::TrustLineAsset::Native,
        xdr::Asset::CreditAlphanum4(a) => xdr::TrustLineAsset::CreditAlphanum4(a),
        xdr::Asset::CreditAlphanum12(a) => xdr::TrustLineAsset::CreditAlphanum12(a),
    };
    let trust_key = xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine {
        account_id: account_id.clone(),
        asset: trust_asset.clone(),
    });
    let trustline = xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Trustline(xdr::TrustLineEntry {
            account_id,
            asset: trust_asset,
            balance: 0,
            limit: i64::MAX,
            flags: xdr::TrustLineFlags::AuthorizedFlag as u32,
            ext: xdr::TrustLineEntryExt::V0,
        }),
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    };
    env.host()
        .add_ledger_entry(&Rc::new(trust_key), &Rc::new(trustline), None)
        .unwrap();
}

struct Fixture<'a> {
    env: &'a Env,
    office: OfficeClient<'a>,
    registry: RegistryClient<'a>,
    desk: DeskClient<'a>,
    token: token::TokenClient<'a>,
    asset_admin: token::StellarAssetClient<'a>,
    host: Address,
    buyer: Address,
    upgrader: Address,
    seller: Address,
    organizer: Address,
}

fn fixture(env: &Env) -> Fixture<'_> {
    env.ledger().set_network_id(TESTNET_ID);
    env.ledger().set_timestamp(1_000_000);
    env.ledger().set_sequence_number(100);
    env.mock_all_auths();
    let root = g(env, G_KEYS[0]);
    let host = g(env, G_KEYS[1]);
    let buyer = g(env, G_KEYS[2]);
    let upgrader = g(env, G_KEYS[3]);
    let seller = g(env, G_KEYS[4]);
    let organizer = g(env, G_KEYS[5]);
    let office_id = env.register(office::Office, (root,));
    let registry_id = env.register(shared::registry::WASM, (office_id.clone(),));
    let office = OfficeClient::new(env, &office_id);
    office.bind(&registry_id);
    let registry = RegistryClient::new(env, &registry_id);
    let sac = env.register_stellar_asset_contract_v2(g(env, G_KEYS[6]));
    let token_id = sac.address();
    for actor in [&buyer, &upgrader, &seller, &organizer] {
        prepare_account(env, actor, &sac.asset());
    }
    let desk_id = env.register(Desk, (office_id, registry_id, token_id.clone()));
    let desk = DeskClient::new(env, &desk_id);
    let token = token::TokenClient::new(env, &token_id);
    let asset_admin = token::StellarAssetClient::new(env, &token_id);
    Fixture {
        env,
        office,
        registry,
        desk,
        token,
        asset_admin,
        host,
        buyer,
        upgrader,
        seller,
        organizer,
    }
}

fn deal(case: &Case, end: u32) -> Deal {
    let (_, _, _, net, extra) = quote(
        case.ga_face,
        case.vip_face,
        case.ga_face,
        case.vip_face,
        case.royalty,
        case.cap_bps,
    )
    .unwrap();
    Deal {
        event: case.event,
        ga: case.ga.clone(),
        vip: case.vip.clone(),
        buyer: case.buyer.clone(),
        upgrader: case.upgrader.clone(),
        seller: case.seller.clone(),
        organizer: case.organizer.clone(),
        g: case.ga_face,
        v: case.vip_face,
        bid_max: case.ga_face,
        extra_max: extra,
        seller_min: net,
        royalty: case.royalty,
        cap_bps: case.cap_bps,
        end,
    }
}

fn funded(f: &Fixture<'_>, profile: u32, buyer: i128, upgrader: i128) -> Case {
    let case = f.office.issue(
        &f.host,
        &f.buyer,
        &f.upgrader,
        &f.seller,
        &f.organizer,
        &profile,
    );
    f.asset_admin.mint(&f.buyer, &buyer);
    f.asset_admin.mint(&f.upgrader, &upgrader);
    case
}

#[test]
fn independent_sales_in_order_pay_exact_five_net() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded(&f, 0, 40 * 10_000_000, 60 * 10_000_000);
    let d = deal(&case, 160);
    // Buying VIP first fails because U has only 60, not the full 100 sale price.
    assert!(f.desk.try_sell_vip(&d).is_err());
    f.desk.sell_ga(&d);
    assert_eq!(f.registry.owner_of(&case.ga), f.buyer);
    assert_eq!(f.token.balance(&f.upgrader), 100 * 10_000_000);
    f.desk.sell_vip(&d);
    assert_eq!(f.registry.owner_of(&case.vip), f.upgrader);
    assert_eq!(f.token.balance(&f.buyer), 0);
    assert_eq!(f.token.balance(&f.upgrader), 0);
    assert_eq!(f.token.balance(&f.seller), 100 * 10_000_000);
}

#[test]
fn hard_hold_blocks_withdrawal_and_delivers_after_ga_sale() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded(&f, 0, 40 * 10_000_000, 60 * 10_000_000);
    let d = deal(&case, 160);
    f.desk.reserve(&d);
    assert_eq!(f.registry.owner_of(&case.vip), f.desk.address);
    assert!(f.office.try_withdraw(&case.event).is_err());
    f.desk.sell_ga(&d);
    assert!(f.desk.try_reserve(&d).is_err());
    f.desk.buy_held(&d);
    assert_eq!(f.registry.owner_of(&case.vip), f.upgrader);
    assert_eq!(f.token.balance(&f.seller), 100 * 10_000_000);
    assert_eq!(f.token.balance(&f.buyer), 0);
    assert_eq!(f.token.balance(&f.upgrader), 0);
}

#[test]
fn expired_hold_returns_only_to_seller_after_end_and_is_not_buyable() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded(&f, 0, 40 * 10_000_000, 60 * 10_000_000);
    let d = deal(&case, 160);
    f.desk.reserve(&d);
    assert!(f.desk.try_return_expired(&case.event).is_err());
    env.ledger().set_sequence_number(161);
    f.desk.return_expired(&case.event);
    assert_eq!(f.registry.owner_of(&case.vip), f.seller);
    let held = f.desk.hold(&case.event).unwrap();
    assert!(!held.active && held.returned);
    assert!(f.desk.try_buy_held(&d).is_err());
    assert!(f.desk.try_return_expired(&case.event).is_err());
}

#[test]
fn reciprocal_swap_wins_with_different_preferences_and_refuses_replay() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded(&f, 0, 40 * 10_000_000, 60 * 10_000_000);
    let d = deal(&case, 160);
    f.desk.swap(&d);
    assert_eq!(f.registry.owner_of(&case.ga), f.seller);
    assert_eq!(f.registry.owner_of(&case.vip), f.upgrader);
    assert_eq!(f.token.balance(&f.seller), 60 * 10_000_000);
    assert_eq!(f.token.balance(&f.buyer), 40 * 10_000_000);
    assert!(f.desk.try_swap(&d).is_err());
}

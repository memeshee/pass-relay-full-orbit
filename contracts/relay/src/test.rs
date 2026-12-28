extern crate std;
use super::*;
use shared::policy::TESTNET_ID;
use shared::{OfficeClient, RegistryClient};
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::{token, Env, String};

const G_KEYS: [&str; 10] = [
    "GA6G2UTCTBVCP3P5TLCDK35I2UOF6QCYINAKNBRKYEBI42L44TZ362MY",
    "GBOTNIX6AQWWDJEFQEXL322FXPEC2HGMTCDKQFWRH4PIDNLOYUSSM54B",
    "GAU4XAQDU7AIYEO5DYRWS7TPJNARZAGWRY3S2GYWYQ6BCWTQHLTLYSAK",
    "GDTT27KMECPTY5JAFORPTJICBFDCMTNNP46UJWPSHBNZ3GHS4FIVYSFJ",
    "GB5J45DK5DGMNWYST4IMZ7QDJPX4NDNRQXQDGFIG2NVNE7R3QYXGVOCA",
    "GBI523XT6LAL3IOS4CURLISQV5C7FTIEDYBR52VQVDZZHOPO56QMXV3Z",
    "GCRZOWYVVU4GGPH6ET3TB4KUNABX6DY4NDNBYESX2IGITBFHUVRE2FBR",
    "GAXKCM5QN2MHKIWRHTMZA6W3T4545BMKRSIH73J7IEDNT4FWZD6ATSF2",
    "GCIEO5K6DR5ZSUPCZDCKZVA4UU4YIJE77ZND6VBG2YMAL5WDOFBLMSGU",
    "GCAHSNULUGJV42C2UTV222AT5SYIQGEDB6BFKSCR3ZQBVXTJ74UJNNTL",
];

fn g(env: &Env, key: &str) -> Address {
    Address::from_string(&String::from_str(env, key))
}

/// Local-host setup: ordinary G accounts need an account entry and a trustline
/// before an issued test asset can be minted or transferred to them.
fn prepare_account(env: &Env, address: &Address, asset: &soroban_sdk::xdr::Asset) {
    use soroban_sdk::xdr;
    use std::rc::Rc;
    let sc: xdr::ScAddress = address.try_into().unwrap();
    let xdr::ScAddress::Account(account_id) = sc else {
        panic!("expected G account");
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
    relay: RelayClient<'a>,
    token: token::TokenClient<'a>,
    asset_admin: token::StellarAssetClient<'a>,
    root: Address,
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
    let issuer = g(env, G_KEYS[0]);
    let office_id = env.register(office::Office, (root.clone(),));
    let registry_id = env.register(shared::registry::WASM, (office_id.clone(),));
    let office = OfficeClient::new(env, &office_id);
    office.bind(&registry_id);
    let registry = RegistryClient::new(env, &registry_id);
    let sac = env.register_stellar_asset_contract_v2(issuer);
    let token_id = sac.address();
    for actor in [&buyer, &upgrader, &seller, &organizer] {
        prepare_account(env, actor, &sac.asset());
    }
    let relay_id = env.register(
        Relay,
        (office_id.clone(), registry_id.clone(), token_id.clone()),
    );
    let relay = RelayClient::new(env, &relay_id);
    let token = token::TokenClient::new(env, &token_id);
    let asset_admin = token::StellarAssetClient::new(env, &token_id);
    Fixture {
        env,
        office,
        registry,
        relay,
        token,
        asset_admin,
        root,
        host,
        buyer,
        upgrader,
        seller,
        organizer,
    }
}

fn deal(case: &Case, end: u32) -> Deal {
    let (_, _, _credit, net, extra) = if case.cap_bps == 0 {
        (
            0,
            0,
            case.ga_face,
            case.vip_face,
            case.vip_face - case.ga_face,
        )
    } else {
        quote(
            case.ga_face,
            case.vip_face,
            case.ga_face,
            case.vip_face,
            case.royalty,
            case.cap_bps,
        )
        .unwrap()
    };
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

fn funded_case(f: &Fixture<'_>, profile: u32, buyer_funds: i128, extra_funds: i128) -> Case {
    let case = f.office.issue(
        &f.host,
        &f.buyer,
        &f.upgrader,
        &f.seller,
        &f.organizer,
        &profile,
    );
    f.asset_admin.mint(&f.buyer, &buyer_funds);
    f.asset_admin.mint(&f.upgrader, &extra_funds);
    case
}

#[test]
fn linked_exchange_moves_both_existing_rights_and_exact_net_payments() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded_case(&f, 0, 40 * 10_000_000, 60 * 10_000_000);
    let terms = deal(&case, 160);
    env.auths();
    let receipt = f.relay.settle(&terms);
    let auths = env.auths();
    assert_eq!(receipt.credit, 40 * 10_000_000);
    assert_eq!(receipt.net, 100 * 10_000_000);
    assert_eq!(receipt.extra, 60 * 10_000_000);
    assert_eq!(receipt.rg, 0);
    assert_eq!(receipt.rv, 0);
    assert_eq!(receipt.ledger, 100);
    assert_eq!(f.registry.owner_of(&case.ga), f.buyer);
    assert_eq!(f.registry.owner_of(&case.vip), f.upgrader);
    assert_eq!(f.token.balance(&f.buyer), 0);
    assert_eq!(f.token.balance(&f.upgrader), 0);
    assert_eq!(f.token.balance(&f.seller), 100 * 10_000_000);
    assert_eq!(f.token.balance(&f.organizer), 0);
    let mut signers: std::vec::Vec<Address> = auths.iter().map(|(a, _)| a.clone()).collect();
    signers.sort();
    let mut expected = std::vec![f.buyer.clone(), f.upgrader.clone(), f.seller.clone()];
    expected.sort();
    assert_eq!(signers, expected);
    assert_eq_receipt(&f.relay.receipt(&case.event), &receipt);
}

fn assert_eq_receipt(value: &Option<Receipt>, receipt: &Receipt) {
    assert_eq!(value, &Some(receipt.clone()));
}

#[test]
fn fee_profile_refuses_a_60_cap_and_sets_62_exactly() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded_case(&f, 1, 40 * 10_000_000, 62 * 10_000_000);
    let mut terms = deal(&case, 160);
    let (rg, rv, credit, net, extra) = quote(
        case.ga_face,
        case.vip_face,
        case.ga_face,
        case.vip_face,
        500,
        10_000,
    )
    .unwrap();
    assert_eq!(
        (rg, rv, credit, net, extra),
        (
            2 * 10_000_000,
            5 * 10_000_000,
            38 * 10_000_000,
            95 * 10_000_000,
            62 * 10_000_000
        )
    );
    terms.extra_max = 60 * 10_000_000;
    assert!(f.relay.try_settle(&terms).is_err());
    assert_eq!(f.registry.owner_of(&case.ga), f.upgrader);
    terms.extra_max = extra;
    let receipt = f.relay.settle(&terms);
    assert_eq!(receipt.extra, 62 * 10_000_000);
    assert_eq!(f.token.balance(&f.buyer), 0);
    assert_eq!(f.token.balance(&f.upgrader), 0);
    assert_eq!(f.token.balance(&f.seller), 95 * 10_000_000);
    assert_eq!(f.token.balance(&f.organizer), 7 * 10_000_000);
}

#[test]
fn independent_price_profile_spends_exactly_the_975_difference() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded_case(&f, 2, 500 * 10_000_000, 975 * 10_000_000);
    let receipt = f.relay.settle(&deal(&case, 160));
    assert_eq!(receipt.extra, 975 * 10_000_000);
    assert_eq!(f.token.balance(&f.buyer), 0);
    assert_eq!(f.token.balance(&f.upgrader), 0);
    assert_eq!(f.token.balance(&f.seller), 1_475 * 10_000_000);
    assert_eq!(f.registry.owner_of(&case.vip), f.upgrader);
}

#[test]
fn withdrawal_and_replay_cannot_settle_or_move_anything() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded_case(&f, 0, 40 * 10_000_000, 60 * 10_000_000);
    let terms = deal(&case, 160);
    f.office.withdraw(&case.event);
    assert!(f.relay.try_settle(&terms).is_err());
    assert_eq!(f.token.balance(&f.buyer), 40 * 10_000_000);
    assert_eq!(f.token.balance(&f.upgrader), 60 * 10_000_000);
    assert_eq!(f.registry.owner_of(&case.ga), f.upgrader);
    assert_eq!(f.registry.owner_of(&case.vip), f.seller);

    let second_host = g(&env, G_KEYS[7]);
    let second = f.office.issue(
        &second_host,
        &f.buyer,
        &f.upgrader,
        &f.seller,
        &f.organizer,
        &0,
    );
    let second_terms = deal(&second, 160);
    f.relay.settle(&second_terms);
    assert!(f.relay.try_settle(&second_terms).is_err());
    assert_eq!(f.registry.owner_of(&second.ga), f.buyer);
    assert_eq!(f.registry.owner_of(&second.vip), f.upgrader);
}

#[test]
fn wrong_owner_and_disabled_resale_fail_before_any_payment() {
    let env = Env::default();
    let f = fixture(&env);
    let case = funded_case(&f, 3, 40 * 10_000_000, 60 * 10_000_000);
    let terms = deal(&case, 160);
    assert!(f.relay.try_settle(&terms).is_err());
    assert_eq!(f.registry.owner_of(&case.ga), f.upgrader);
    assert_eq!(f.token.balance(&f.buyer), 40 * 10_000_000);
    let other_host = g(&env, G_KEYS[8]);
    let other = f.office.issue(
        &other_host,
        &f.buyer,
        &f.seller,
        &f.upgrader,
        &f.organizer,
        &0,
    );
    let wrong = deal(&other, 160);
    assert!(f.relay.try_settle(&wrong).is_err());
    assert_eq!(f.registry.owner_of(&other.ga), f.seller);
}

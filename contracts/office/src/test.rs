extern crate std;
use super::*;
use shared::{RegistryClient, TicketStatus};
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::{Env, String};

const G_KEYS: [&str; 6] = [
    "GA6G2UTCTBVCP3P5TLCDK35I2UOF6QCYINAKNBRKYEBI42L44TZ362MY",
    "GBOTNIX6AQWWDJEFQEXL322FXPEC2HGMTCDKQFWRH4PIDNLOYUSSM54B",
    "GAU4XAQDU7AIYEO5DYRWS7TPJNARZAGWRY3S2GYWYQ6BCWTQHLTLYSAK",
    "GDTT27KMECPTY5JAFORPTJICBFDCMTNNP46UJWPSHBNZ3GHS4FIVYSFJ",
    "GB5J45DK5DGMNWYST4IMZ7QDJPX4NDNRQXQDGFIG2NVNE7R3QYXGVOCA",
    "GBI523XT6LAL3IOS4CURLISQV5C7FTIEDYBR52VQVDZZHOPO56QMXV3Z",
];

fn g(env: &Env, key: &str) -> Address {
    Address::from_string(&String::from_str(env, key))
}

fn actors(env: &Env) -> (Address, Address, Address, Address, Address) {
    (
        g(env, G_KEYS[1]),
        g(env, G_KEYS[2]),
        g(env, G_KEYS[3]),
        g(env, G_KEYS[4]),
        g(env, G_KEYS[5]),
    )
}

fn setup(env: &Env) -> (OfficeClient<'_>, RegistryClient<'_>, Address, Address) {
    env.ledger().set_network_id(shared::policy::TESTNET_ID);
    let root = g(env, G_KEYS[0]);
    let office = env.register(Office, (root.clone(),));
    let registry = env.register(shared::registry::WASM, (office.clone(),));
    let office_client = OfficeClient::new(env, &office);
    env.mock_all_auths();
    office_client.bind(&registry);
    let auths = env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, root);
    let registry_client = RegistryClient::new(env, &registry);
    (office_client, registry_client, office, registry)
}

#[test]
fn binds_once_and_issues_exactly_two_existing_rights() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000_000);
    let (office, registry, office_id, registry_id) = setup(&env);
    assert_eq!(office.registry(), registry_id);
    assert_eq!(registry.get_admin(), office_id);
    let (host, buyer, upgrader, seller, organizer) = actors(&env);
    let case = office.issue(&host, &buyer, &upgrader, &seller, &organizer, &0);
    assert_eq!(case.ga_face, 40 * 10_000_000);
    assert_eq!(case.vip_face, 100 * 10_000_000);
    assert_eq!(registry.owner_of(&case.ga), upgrader);
    assert_eq!(registry.owner_of(&case.vip), seller);
    assert_eq!(
        registry.get_ticket(&case.ga).seat,
        String::from_str(&env, "GA-01")
    );
    assert_eq!(
        registry.get_ticket(&case.vip).seat,
        String::from_str(&env, "VIP-01")
    );
    assert_eq!(office.get_case(&case.event), case);
    assert!(office.eligible(&case.event, &case.ga, &upgrader));
    assert!(!office.eligible(&case.event, &case.ga, &buyer));
    assert!(!office.eligible(&case.event, &case.vip, &upgrader));
    assert!(office
        .try_issue(&host, &buyer, &upgrader, &seller, &organizer, &0)
        .is_err());
    assert!(office.try_bind(&registry_id).is_err());
}

#[test]
fn rejects_duplicate_actor_bad_profile_and_unbound_calls() {
    let env = Env::default();
    env.ledger().set_network_id(shared::policy::TESTNET_ID);
    let root = g(&env, G_KEYS[0]);
    let office_id = env.register(Office, (root.clone(),));
    let office = OfficeClient::new(&env, &office_id);
    env.mock_all_auths();
    let (host, buyer, upgrader, seller, organizer) = actors(&env);
    assert!(office
        .try_issue(&host, &buyer, &upgrader, &seller, &organizer, &0)
        .is_err());
    let registry = env.register(shared::registry::WASM, (office_id.clone(),));
    office.bind(&registry);
    assert!(office
        .try_issue(&host, &buyer, &upgrader, &buyer, &organizer, &0)
        .is_err());
    assert!(office
        .try_issue(&host, &buyer, &upgrader, &seller, &organizer, &5)
        .is_err());
    assert!(office
        .try_issue(&host, &host, &upgrader, &seller, &organizer, &0)
        .is_err());
    assert!(office.try_bind(&registry).is_err());
}

#[test]
fn withdrawal_is_terminal_and_admission_is_once_for_the_actual_holder() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000_000);
    let (office, registry, _, _) = setup(&env);
    let (host, buyer, upgrader, seller, organizer) = actors(&env);
    let case = office.issue(&host, &buyer, &upgrader, &seller, &organizer, &0);
    assert!(!office.withdrawn(&case.event));
    office.withdraw(&case.event);
    assert!(office.withdrawn(&case.event));
    assert!(office.try_withdraw(&case.event).is_err());
    assert_eq!(registry.owner_of(&case.vip), seller);
    assert!(office.eligible(&case.event, &case.vip, &seller));
    assert!(office.try_admit(&case.event, &case.vip, &upgrader).is_err());
    office.admit(&case.event, &case.vip, &seller);
    assert_eq!(
        registry.get_ticket(&case.vip).status,
        TicketStatus::CheckedIn
    );
    assert!(!office.eligible(&case.event, &case.vip, &seller));
    assert!(office.try_admit(&case.event, &case.vip, &seller).is_err());
}

#[test]
fn premature_and_expired_entries_are_rejected() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000_000);
    let (office, _, _, _) = setup(&env);
    let (host, buyer, upgrader, seller, organizer) = actors(&env);
    let case = office.issue(&host, &buyer, &upgrader, &seller, &organizer, &4);
    assert_eq!(case.from, 1_003_600);
    assert!(!office.eligible(&case.event, &case.ga, &upgrader));
    assert!(office.try_admit(&case.event, &case.ga, &upgrader).is_err());
    env.ledger().set_timestamp(case.from);
    assert!(office.eligible(&case.event, &case.ga, &upgrader));
    env.ledger().set_timestamp(case.until + 1);
    assert!(!office.eligible(&case.event, &case.ga, &upgrader));
    assert!(office.try_admit(&case.event, &case.ga, &upgrader).is_err());
}

//! Unmodified Tickie ticket registry release, MIT licensed (see vendor/tickie).
//! The digest pin makes an accidental binary change a compile-time error.
soroban_sdk::contractimport!(
    file = "../../vendor/tickie/registry.wasm",
    sha256 = "85e001a34f3f0acc8f93007a2e8945b26bedb5f19d0b3662b782ed9cb350acac"
);

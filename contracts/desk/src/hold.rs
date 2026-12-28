use crate::Key;
use shared::policy::extend_key;
use shared::Hold;
use soroban_sdk::Env;

pub fn get(env: &Env, event: u64) -> Option<Hold> {
    env.storage().persistent().get(&Key::Hold(event))
}

pub fn put(env: &Env, event: u64, hold: &Hold) {
    let key = Key::Hold(event);
    env.storage().persistent().set(&key, hold);
    extend_key(env, &key);
}

pub fn active(env: &Env, event: u64) -> Option<Hold> {
    get(env, event).filter(|hold| hold.active && !hold.returned)
}

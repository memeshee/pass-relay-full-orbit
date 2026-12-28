import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Address, Asset, hash, Keypair, Operation, rpc, scValToNative, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { assertNetwork, TESTNET } from '../src/stellar/network';
import { loadSpec } from '../src/stellar/codec';
import { assertFeeWithinCap, pollTransaction, replaceAuth, submitOnce } from '../src/stellar/submit';
import { hashWasm, type NetworkManifest } from '../src/stellar/read';

const CORE = 10_000_000n;
const WASM = {
  registry: 'vendor/tickie/registry.wasm',
  office: 'target/wasm32v1-none/release/office.wasm',
  relay: 'target/wasm32v1-none/release/relay.wasm',
  desk: 'target/wasm32v1-none/release/desk.wasm',
};

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function cleanRevision(): string {
  const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim();
  if (status) throw new Error('Refusing to deploy with modified tracked files. Commit the exact source first.');
  return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

async function sendOperation(
  server: rpc.Server,
  signer: Keypair,
  operation: xdr.Operation,
  maxFee: bigint,
): Promise<{ hash: string; ledger: number; feeCharged: string; retval?: unknown }> {
  const account = await server.getAccount(signer.publicKey());
  const now = Math.floor(Date.now() / 1000);
  const tx = new TransactionBuilder(account, { fee: '100', networkPassphrase: TESTNET.passphrase })
    .addOperation(operation as never)
    .setTimebounds(now - 5, now + 90)
    .build();
  const record = await server.simulateTransaction(tx, undefined, 'record', true);
  if (rpc.Api.isSimulationError(record)) throw new Error(`Deployment simulation failed: ${record.error.slice(0, 300)}`);
  if (rpc.Api.isSimulationRestore(record) || !rpc.Api.isSimulationSuccess(record)) throw new Error('Deployment simulation is inconclusive.');
  const entries = record.result?.auth ?? [];
  const withAuth = entries.length > 0 ? replaceAuth(tx, entries).build() : tx;
  const sim = await server.simulateTransaction(withAuth, undefined, 'enforce', true);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`Deployment enforcement failed: ${sim.error.slice(0, 300)}`);
  if (rpc.Api.isSimulationRestore(sim) || !rpc.Api.isSimulationSuccess(sim)) throw new Error('Deployment enforcement is inconclusive.');
  const assembled = rpc.assembleTransaction(withAuth, sim).build();
  assertFeeWithinCap(assembled, maxFee);
  assembled.sign(signer);
  const receipt = await submitOnce(server, assembled);
  const polled = await pollTransaction(server, receipt.hash, { timeoutMs: 60_000 });
  if (polled.status !== 'SUCCESS') {
    throw new Error(`Deployment transaction ${receipt.hash} did not confirm: ${receipt.sendStatus} ${receipt.error ?? polled.status}`);
  }
  return {
    hash: receipt.hash,
    ledger: polled.ledger ?? 0,
    feeCharged: polled.feeCharged ?? '0',
    retval: sim.result?.retval,
  };
}

function requireWasm(path: string): Uint8Array {
  if (!existsSync(path)) throw new Error(`Missing ${path}. Build contracts with stellar contract build --locked --optimize=false first.`);
  return readFileSync(path);
}

async function verifyDeploymentCode(server: rpc.Server, id: string, expected: Uint8Array): Promise<string> {
  const code = await server.getContractWasmByContractId(id);
  const actualHash = hashWasm(code);
  if (actualHash !== sha256(expected)) throw new Error(`Deployed code hash mismatch for ${id}.`);
  const instance = await server.getContractInstance(id);
  if (instance.executable.type !== 'contractExecutableWasm') throw new Error(`Expected direct WASM executable for ${id}.`);
  return actualHash;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const server = new rpc.Server(TESTNET.rpcUrl);
  const snapshot = await assertNetwork(server);
  const revision = cleanRevision();
  const registryWasm = requireWasm(WASM.registry);
  const officeWasm = requireWasm(WASM.office);
  const relayWasm = requireWasm(WASM.relay);
  const full = args.includes('--full');
  const deskWasm = full ? requireWasm(WASM.desk) : undefined;
  if (hashWasm(registryWasm) !== '85e001a34f3f0acc8f93007a2e8945b26bedb5f19d0b3662b782ed9cb350acac') {
    throw new Error('Vendored Tickie registry digest does not match the pinned release.');
  }
  const officeSpec = loadSpec(officeWasm);
  const relaySpec = loadSpec(relayWasm);
  const deskSpec = deskWasm ? loadSpec(deskWasm) : undefined;
  const registrySpec = loadSpec(registryWasm);

  const deployer = Keypair.random();
  console.log(`Fresh Testnet deployer: ${deployer.publicKey()} (temporary; no key saved)`);
  await server.fundAddress(deployer.publicKey());
  const steps: NetworkManifest['steps'] = [];
  const deployerAddress = Address.fromString(deployer.publicKey());

  async function upload(name: string, wasm: Uint8Array): Promise<Uint8Array> {
    console.log(`Uploading ${name} WASM…`);
    const wasmHash = hash(wasm);
    const op = Operation.uploadContractWasm({ wasm }) as unknown as xdr.Operation;
    const step = await sendOperation(server, deployer, op, 100_000_000n);
    steps.push({ name: `upload:${name}`, hash: step.hash, ledger: step.ledger, feeCharged: step.feeCharged });
    return wasmHash;
  }

  async function deploy(name: string, wasm: Uint8Array, constructorArgs: unknown[]): Promise<string> {
    const wasmHash = await upload(name, wasm);
    console.log(`Deploying ${name}…`);
    const op = Operation.createCustomContract({
      address: deployerAddress,
      wasmHash,
      salt: randomBytes(32),
      constructorArgs: constructorArgs as never[],
    }) as unknown as xdr.Operation;
    const step = await sendOperation(server, deployer, op, 100_000_000n);
    steps.push({ name: `deploy:${name}`, hash: step.hash, ledger: step.ledger, feeCharged: step.feeCharged });
    let id: string | undefined;
    if (step.retval) {
      const native = scValToNative(step.retval as xdr.ScVal) as unknown;
      if (typeof native === 'string' && native.startsWith('C')) id = native;
      else if (native && typeof native === 'object' && 'address' in native) {
        const candidate = (native as { address: unknown }).address;
        if (typeof candidate === 'string' && candidate.startsWith('C')) id = candidate;
      }
    }
    if (!id) {
      throw new Error(`Could not read the deployed ${name} address from simulation return.`);
    }
    await verifyDeploymentCode(server, id, wasm);
    return id;
  }

  const officeId = await deploy('office', officeWasm, officeSpec.funcArgsToScVals('__constructor', { root: deployer.publicKey() }));
  const registryId = await deploy('registry', registryWasm, registrySpec.funcArgsToScVals('__constructor', { admin: officeId }));
  console.log('Binding office to registry…');
  const bindOp = Operation.invokeContractFunction({
    contract: officeId,
    function: 'bind',
    args: officeSpec.funcArgsToScVals('bind', { registry: registryId }),
  }) as unknown as xdr.Operation;
  const bound = await sendOperation(server, deployer, bindOp, 100_000_000n);
  steps.push({ name: 'office:bind', hash: bound.hash, ledger: bound.ledger, feeCharged: bound.feeCharged });
  const assetId = Asset.native().contractId(TESTNET.passphrase);
  const assetInstance = await server.getContractInstance(assetId);
  if (assetInstance.executable.type !== 'contractExecutableStellarAsset') throw new Error('Native SAC not deployed at expected address.');
  const relayId = await deploy(
    'relay',
    relayWasm,
    relaySpec.funcArgsToScVals('__constructor', { office: officeId, registry: registryId, asset: assetId }),
  );
  let deskId: string | undefined;
  if (full && deskWasm && deskSpec) {
    deskId = await deploy(
      'desk',
      deskWasm,
      deskSpec.funcArgsToScVals('__constructor', { office: officeId, registry: registryId, asset: assetId }),
    );
  }

  const manifest: NetworkManifest = {
    version: 1,
    network: 'testnet',
    passphrase: TESTNET.passphrase,
    rpcUrl: TESTNET.rpcUrl,
    horizonUrl: TESTNET.horizonUrl,
    protocol: snapshot.protocolVersion,
    createdAt: new Date().toISOString(),
    createdLedger: snapshot.latestLedger,
    deployerPublicKey: deployer.publicKey(),
    sourceRevision: revision,
    registry: {
      id: registryId,
      wasmSha256: sha256(registryWasm),
      sourceTag: 'v0.1.0_contracts_ticket_registry_ticket-registry_cli27.0.0',
      sourceCommit: 'b3b70e9232c389edae47fe9b4f2abc15086f1f2b',
      license: 'MIT',
    },
    office: { id: officeId, wasmSha256: sha256(officeWasm) },
    relay: { id: relayId, wasmSha256: sha256(relayWasm) },
    ...(deskId && deskWasm ? { desk: { id: deskId, wasmSha256: sha256(deskWasm) } } : {}),
    asset: { id: assetId, kind: 'native-sac' },
    configs: {
      officeRegistry: registryId,
      relayOffice: officeId,
      relayRegistry: registryId,
      relayAsset: assetId,
    },
    steps,
  };
  mkdirSync('public', { recursive: true });
  writeFileSync('public/network.json', `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Deployed office=${officeId} registry=${registryId} relay=${relayId}${deskId ? ` desk=${deskId}` : ''}`);
  console.log(`Wrote public/network.json (source ${revision.slice(0, 7)}). No deployment secret was retained.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

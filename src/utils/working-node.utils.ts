import { Rpc } from '@interfaces/rpc.interface';
import RpcUtils from '@popup/hive/utils/rpc.utils';
import { LocalStorageKeyEnum } from '@reference-data/local-storage-key.enum';
import { config as HiveTxConfig } from 'hive-tx';
import LocalStorageUtils from 'src/utils/localStorage.utils';
import Logger from 'src/utils/logger.utils';

/**
 * What to do when the Pixa node in use stops answering, everywhere the wallet reads from one: its own window, the
 * windows sites open, and the background that signs for them. With automatic switching on, the wallet moves to
 * another node by itself. With it off, no other node hears from it until the person says so.
 */

// Blocks come every three seconds. A node this far behind has stopped following the chain.
const LATE_MS = 5 * 60 * 1000;

type Listener = {
  /** The wallet moved to this node. */
  moved?: (rpc: Rpc) => void;
  /** This node isn't working, and another may only be tried if the person agrees. */
  ask?: (rpc: Rpc) => void;
  /** No node is working, as when the device is offline. */
  stuck?: () => void;
};

let listener: Listener = {};
let checking: Promise<Rpc | undefined> | undefined;

const listen = (to: Listener) => {
  listener = to;
};

const isAutomatic = async () =>
  !!(await LocalStorageUtils.getValueFromLocalStorage(
    LocalStorageKeyEnum.SWITCH_RPC_AUTO,
  ));

const getNodeInUse = (): Rpc =>
  RpcUtils.getFullList().find((rpc) => rpc.uri === HiveTxConfig.node) ?? {
    uri: HiveTxConfig.node,
    testnet: false,
  };

const isLate = (headTime: number) => Date.now() - headTime > LATE_MS;

const findWorkingNode = async (current: Rpc): Promise<Rpc | undefined> => {
  const currentHead = await RpcUtils.getHeadTime(current.uri);
  if (currentHead && !isLate(currentHead)) return current;

  const others = RpcUtils.getFullList().filter(
    (rpc) => rpc.uri !== current.uri && !rpc.testnet,
  );
  const late: { rpc: Rpc; headTime: number }[] = [];
  // One first: it nearly always answers, and then the rest never hear from this wallet.
  for (const group of [others.slice(0, 1), others.slice(1)]) {
    const headTimes = await Promise.all(
      group.map((rpc) => RpcUtils.getHeadTime(rpc.uri)),
    );
    const upToDate = group.find(
      (_, index) => headTimes[index] && !isLate(headTimes[index]!),
    );
    if (upToDate) return upToDate;
    group.forEach((rpc, index) => {
      if (headTimes[index]) late.push({ rpc, headTime: headTimes[index]! });
    });
  }

  // Every node that answers looks late, so it's this device's clock that's wrong. The furthest along will do, and
  // there's no reason to leave the one in use for a node that's level with it.
  const [furthest] = late.sort((a, b) => b.headTime - a.headTime);
  if (!furthest) return currentHead ? current : undefined;
  return currentHead && furthest.headTime - currentHead < LATE_MS
    ? current
    : furthest.rpc;
};

const checkNow = async (): Promise<Rpc | undefined> => {
  const current = getNodeInUse();
  if (!(await isAutomatic())) {
    if (await RpcUtils.checkRpcStatus(current.uri)) return current;
    listener.ask?.(current);
    return undefined;
  }
  const found = await findWorkingNode(current);
  // The person may have chosen another node meanwhile. That's the one to go on with.
  if (HiveTxConfig.node !== current.uri) return getNodeInUse();
  if (!found) {
    listener.stuck?.();
    return undefined;
  }
  if (found.uri !== current.uri) {
    Logger.info(`${current.uri} isn't working. Using ${found.uri}`);
    HiveTxConfig.node = found.uri;
    await LocalStorageUtils.saveValueInLocalStorage(
      LocalStorageKeyEnum.CURRENT_RPC,
      found,
    );
    listener.moved?.(found);
  }
  return found;
};

/** The node to go on with: the one in use if it's working, or the one the wallet has just moved to. */
const check = (): Promise<Rpc | undefined> => {
  // A screen's reads fail together. They share one check.
  checking = checking ?? checkNow().finally(() => (checking = undefined));
  return checking;
};

/** The node answered, and its answer was an error. Asking it again would only get the same one. */
export class NodeAnswerError extends Error {
  constructor(public answer: unknown) {
    super(JSON.stringify(answer));
  }
}

const isWorthRepeating = (error: any) =>
  !(error instanceof NodeAnswerError) &&
  error?.message !== 'hive_tx_network_error';

/**
 * Runs something that only reads from the node, and once more if that failed because of the node. Never for sending
 * a transaction: one that got no answer may have gone through.
 */
const read = async <T>(ask: () => Promise<T>): Promise<T> => {
  const asked = HiveTxConfig.node;
  try {
    return await ask();
  } catch (error) {
    const node = HiveTxConfig.node === asked ? await check() : getNodeInUse();
    if (node && (node.uri !== asked || isWorthRepeating(error))) return ask();
    throw error;
  }
};

export const WorkingNode = { listen, isAutomatic, getNodeInUse, check, read };

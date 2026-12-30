import { Rpc } from '@interfaces/rpc.interface';
import { setActiveRpc } from '@popup/hive/actions/active-rpc.actions';
import {
  setDisplayChangeRpcPopup,
  setSwitchToRpc,
} from '@popup/hive/actions/rpc-switcher';
import RpcUtils from '@popup/hive/utils/rpc.utils';
import { store } from '@popup/multichain/store';
import { WorkingNode } from 'src/utils/working-node.utils';

// Nodes that weren't working since this window opened, so what's offered next is one that hasn't been tried yet.
const notWorking = new Set<string>();

// Offers a node without trying it first: even checking another node tells it someone's there.
const offerAnother = (current: Rpc) => {
  notWorking.add(current.uri);
  const others = RpcUtils.getFullList().filter(
    (rpc) => rpc.uri !== current.uri && !rpc.testnet,
  );
  if (others.every((rpc) => notWorking.has(rpc.uri))) notWorking.clear();
  store.dispatch(
    setSwitchToRpc(others.find((rpc) => !notWorking.has(rpc.uri))),
  );
  store.dispatch(setDisplayChangeRpcPopup(true));
};

/** Has the wallet's own window follow the node in use, and say when it needs the person. */
export const followWorkingNode = () =>
  WorkingNode.listen({
    moved: (rpc) => store.dispatch(setActiveRpc(rpc)),
    ask: offerAnother,
    stuck: () => {
      store.dispatch(setSwitchToRpc(undefined));
      store.dispatch(setDisplayChangeRpcPopup(true));
    },
  });

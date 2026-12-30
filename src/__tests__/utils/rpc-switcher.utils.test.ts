import RpcUtils from '@popup/hive/utils/rpc.utils';
import { store } from '@popup/multichain/store';
import { HiveActionType } from '@popup/hive/actions/action-type.enum';
import { followWorkingNode } from 'src/utils/rpc-switcher.utils';
import { WorkingNode } from 'src/utils/working-node.utils';

jest.mock('@popup/multichain/store', () => ({
  store: { getState: jest.fn(), dispatch: jest.fn() },
}));

const [FIRST, SECOND, THIRD, FOURTH, FIFTH] = RpcUtils.getFullList();

describe('followWorkingNode', () => {
  let listener: Parameters<typeof WorkingNode.listen>[0];
  const dispatched = () => (store.dispatch as jest.Mock).mock.calls.map(([action]) => action);
  const offered = () =>
    dispatched().find((action) => action.type === HiveActionType.SET_SWITCH_TO_RPC)?.payload;

  beforeEach(() => {
    chrome.runtime.sendMessage = jest.fn();
    jest.spyOn(WorkingNode, 'listen').mockImplementation((to) => {
      listener = to;
    });
    followWorkingNode();
    (store.dispatch as jest.Mock).mockClear();
  });

  afterEach(() => jest.restoreAllMocks());

  it('follows the wallet to the node it moved to', () => {
    listener.moved!(SECOND);
    expect(dispatched()).toEqual([{ type: HiveActionType.SET_ACTIVE_RPC, payload: SECOND }]);
  });

  it('never offers the node that isn’t working, and goes round the others one at a time', () => {
    const seen = [FIRST, SECOND, THIRD, FOURTH].map((down) => {
      (store.dispatch as jest.Mock).mockClear();
      listener.ask!(down);
      expect(dispatched()).toContainEqual({ type: HiveActionType.SET_DISPLAY_SWITCH_RPC, payload: true });
      return offered();
    });
    expect(seen).toEqual([SECOND, THIRD, FOURTH, FIFTH]);
    // All of them tried: round again, still never the one that has just failed.
    (store.dispatch as jest.Mock).mockClear();
    listener.ask!(FIFTH);
    expect(offered()).toEqual(FIRST);
  });

  it('says no node is answering, with none to offer', () => {
    listener.stuck!();
    expect(dispatched()).toEqual([
      { type: HiveActionType.SET_SWITCH_TO_RPC, payload: undefined },
      { type: HiveActionType.SET_DISPLAY_SWITCH_RPC, payload: true },
    ]);
  });
});

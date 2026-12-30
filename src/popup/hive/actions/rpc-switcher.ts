import { Rpc } from '@interfaces/rpc.interface';
import { HiveActionType } from '@popup/hive/actions/action-type.enum';

/** The node to offer, or none when no node is working. */
export const setSwitchToRpc = (rpc?: Rpc) => {
  return {
    type: HiveActionType.SET_SWITCH_TO_RPC,
    payload: rpc,
  };
};

export const setDisplayChangeRpcPopup = (display: boolean) => {
  return {
    type: HiveActionType.SET_DISPLAY_SWITCH_RPC,
    payload: display,
  };
};

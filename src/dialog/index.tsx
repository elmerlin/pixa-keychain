import React from 'react';
import ReactDOM from 'react-dom';
import { BackgroundCommand } from '@reference-data/background-message-key.enum';
import { LocalStorageKeyEnum } from '@reference-data/local-storage-key.enum';
import { HiveTxUtils } from 'src/popup/hive/utils/hive-tx.utils';
import LocalStorageUtils from 'src/utils/localStorage.utils';
import { WorkingNode } from 'src/utils/working-node.utils';
import App from './App';
import './dialog.scss';

// What this window finds out about the node, the background needs for signing and sending.
WorkingNode.listen({
  moved: (rpc) =>
    chrome.runtime.sendMessage({
      command: BackgroundCommand.SAVE_RPC,
      value: rpc,
    }),
});

// Before anything mounts, so an account is never looked up on the default node when another is chosen.
LocalStorageUtils.getValueFromLocalStorage(LocalStorageKeyEnum.CURRENT_RPC)
  .then((rpc) => (rpc ? HiveTxUtils.setRpc(rpc) : undefined))
  .finally(() => {
    ReactDOM.render(<App />, document.getElementById('root'));
  });

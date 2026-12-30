import RpcUtils from '@popup/hive/utils/rpc.utils';
import { LocalStorageKeyEnum } from '@reference-data/local-storage-key.enum';
import { config as HiveTxConfig } from 'hive-tx';
import LocalStorageUtils from 'src/utils/localStorage.utils';
import { NodeAnswerError, WorkingNode } from 'src/utils/working-node.utils';

const [FIRST, SECOND, THIRD, FOURTH] = RpcUtils.getFullList();
const MINUTE = 60 * 1000;

describe('working-node.utils', () => {
  // How old each node's newest block is, in milliseconds. A node that isn't named here doesn't answer.
  let ages: { [uri: string]: number };
  let automatic: boolean;
  let save: jest.SpyInstance;
  let getHeadTime: jest.SpyInstance;
  const moved = jest.fn();
  const ask = jest.fn();
  const stuck = jest.fn();

  beforeEach(() => {
    automatic = true;
    ages = {};
    HiveTxConfig.node = FIRST.uri;
    jest
      .spyOn(LocalStorageUtils, 'getValueFromLocalStorage')
      .mockImplementation(async (key) =>
        key === LocalStorageKeyEnum.SWITCH_RPC_AUTO ? automatic : undefined,
      );
    save = jest
      .spyOn(LocalStorageUtils, 'saveValueInLocalStorage')
      .mockResolvedValue(undefined);
    getHeadTime = jest
      .spyOn(RpcUtils, 'getHeadTime')
      .mockImplementation(async (uri) =>
        uri in ages ? Date.now() - ages[uri] : undefined,
      );
    jest
      .spyOn(RpcUtils, 'checkRpcStatus')
      .mockImplementation(async (uri) => uri in ages);
    WorkingNode.listen({ moved, ask, stuck });
  });

  afterEach(() => {
    WorkingNode.listen({});
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  describe('check', () => {
    it('stays on a node that works, and contacts no other', async () => {
      ages = { [FIRST.uri]: 0, [SECOND.uri]: 0 };
      await expect(WorkingNode.check()).resolves.toEqual(FIRST);
      expect(getHeadTime.mock.calls).toEqual([[FIRST.uri]]);
      expect(save).not.toHaveBeenCalled();
    });

    it('moves from a node that is down to the next one, saves it and says so', async () => {
      ages = { [SECOND.uri]: 0, [THIRD.uri]: 0 };
      await expect(WorkingNode.check()).resolves.toEqual(SECOND);
      expect(HiveTxConfig.node).toBe(SECOND.uri);
      expect(save).toHaveBeenCalledWith(LocalStorageKeyEnum.CURRENT_RPC, SECOND);
      expect(moved).toHaveBeenCalledWith(SECOND);
      expect(getHeadTime).not.toHaveBeenCalledWith(THIRD.uri);
    });

    it('goes past others that are down, in the order they are listed', async () => {
      ages = { [FOURTH.uri]: 0, [THIRD.uri]: 0 };
      await expect(WorkingNode.check()).resolves.toEqual(THIRD);
    });

    it('leaves a node that answers but stopped following the chain, and never moves to one', async () => {
      ages = { [FIRST.uri]: 60 * MINUTE, [SECOND.uri]: 90 * MINUTE, [THIRD.uri]: 0 };
      await expect(WorkingNode.check()).resolves.toEqual(THIRD);
    });

    it('stays where it is when only this device’s clock is wrong', async () => {
      const wrong = 30 * MINUTE;
      ages = { [FIRST.uri]: wrong + 3000, [SECOND.uri]: wrong, [THIRD.uri]: wrong };
      await expect(WorkingNode.check()).resolves.toEqual(FIRST);
      expect(save).not.toHaveBeenCalled();
    });

    it('still leaves a stopped node when this device’s clock is wrong', async () => {
      ages = { [FIRST.uri]: 200 * MINUTE, [SECOND.uri]: 90 * MINUTE, [THIRD.uri]: 30 * MINUTE };
      await expect(WorkingNode.check()).resolves.toEqual(THIRD);
    });

    it('says so when nothing answers, and keeps the node it had', async () => {
      await expect(WorkingNode.check()).resolves.toBeUndefined();
      expect(stuck).toHaveBeenCalledTimes(1);
      expect(HiveTxConfig.node).toBe(FIRST.uri);
      expect(save).not.toHaveBeenCalled();
    });

    it('checks once for reads that fail together', async () => {
      ages = { [SECOND.uri]: 0 };
      await Promise.all([WorkingNode.check(), WorkingNode.check(), WorkingNode.check()]);
      expect(moved).toHaveBeenCalledTimes(1);
      expect(getHeadTime).toHaveBeenCalledTimes(2);
    });

    it('leaves alone a node the person chose while it was looking', async () => {
      ages = { [SECOND.uri]: 0 };
      getHeadTime.mockImplementation(async (uri) => {
        HiveTxConfig.node = THIRD.uri;
        return uri in ages ? Date.now() : undefined;
      });
      await expect(WorkingNode.check()).resolves.toEqual(THIRD);
      expect(HiveTxConfig.node).toBe(THIRD.uri);
      expect(save).not.toHaveBeenCalled();
    });

    it('asks first, and contacts no other node, with automatic switching off', async () => {
      automatic = false;
      ages = { [SECOND.uri]: 0 };
      await expect(WorkingNode.check()).resolves.toBeUndefined();
      expect(ask).toHaveBeenCalledWith(FIRST);
      expect(RpcUtils.checkRpcStatus).toHaveBeenCalledTimes(1);
      expect(RpcUtils.checkRpcStatus).toHaveBeenCalledWith(FIRST.uri);
      expect(getHeadTime).not.toHaveBeenCalled();
      expect(HiveTxConfig.node).toBe(FIRST.uri);
    });
  });

  describe('read', () => {
    const readFrom = () => {
      const asked: string[] = [];
      const read = jest.fn(async () => {
        asked.push(HiveTxConfig.node);
        if (!(HiveTxConfig.node in ages)) throw new Error('Bad Gateway');
        return 'read';
      });
      return { asked, read };
    };

    it('reads again from the node it moved to', async () => {
      ages = { [SECOND.uri]: 0 };
      const { asked, read } = readFrom();
      await expect(WorkingNode.read(read)).resolves.toBe('read');
      expect(asked).toEqual([FIRST.uri, SECOND.uri]);
    });

    it('uses the node another read has already moved to', async () => {
      ages = { [SECOND.uri]: 0 };
      const read = jest
        .fn()
        .mockImplementationOnce(async () => {
          HiveTxConfig.node = SECOND.uri;
          throw new Error('Bad Gateway');
        })
        .mockResolvedValue('read');
      await expect(WorkingNode.read(read)).resolves.toBe('read');
      expect(getHeadTime).not.toHaveBeenCalled();
    });

    it('tries once more when the node had only stumbled', async () => {
      ages = { [FIRST.uri]: 0 };
      const read = jest.fn().mockRejectedValueOnce(new Error('Bad Gateway')).mockResolvedValue('read');
      await expect(WorkingNode.read(read)).resolves.toBe('read');
      expect(read).toHaveBeenCalledTimes(2);
    });

    it.each([new NodeAnswerError({ message: 'no such account' }), new Error('hive_tx_network_error')])(
      'doesn’t repeat what a working node refused or was too slow for: %p',
      async (error) => {
        ages = { [FIRST.uri]: 0, [SECOND.uri]: 0 };
        const read = jest.fn().mockRejectedValue(error);
        await expect(WorkingNode.read(read)).rejects.toBe(error);
        expect(read).toHaveBeenCalledTimes(1);
        expect(HiveTxConfig.node).toBe(FIRST.uri);
      },
    );

    it('fails as it did when no node is working', async () => {
      const { read } = readFrom();
      await expect(WorkingNode.read(read)).rejects.toThrow('Bad Gateway');
      expect(read).toHaveBeenCalledTimes(1);
    });
  });
});

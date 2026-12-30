/**
 * What a node going down does to reading, and to making and sending a transaction. The node is stood in for at
 * `fetch`, so the vendored library's own calls are the ones that run.
 */
import RpcUtils from '@popup/hive/utils/rpc.utils';
import { LocalStorageKeyEnum } from '@reference-data/local-storage-key.enum';
import { config as HiveTxConfig, PrivateKey } from 'hive-tx';
import { HiveTxUtils } from 'src/popup/hive/utils/hive-tx.utils';
import LocalStorageUtils from 'src/utils/localStorage.utils';

const [FIRST, SECOND] = RpcUtils.getFullList();
const key = PrivateKey.fromSeed('a key made up for this test').toString();
const vote: any = ['vote', { voter: 'someone', author: 'pixtopia', permlink: 'a-post', weight: 10000 }];
const properties = { head_block_number: 3353468, head_block_id: '00332b7c'.padEnd(40, '1'), time: '2026-12-30T04:08:57' };

describe('HiveTxUtils when a node goes down', () => {
  let down: Set<string>;
  let asked: { node: string; method: string }[];
  const { fetch: originalFetch } = global as any;

  beforeEach(() => {
    down = new Set([FIRST.uri]);
    asked = [];
    HiveTxConfig.node = FIRST.uri;
    jest.spyOn(LocalStorageUtils, 'getValueFromLocalStorage').mockImplementation(async (name) =>
      name === LocalStorageKeyEnum.SWITCH_RPC_AUTO ? true : undefined,
    );
    jest.spyOn(LocalStorageUtils, 'saveValueInLocalStorage').mockResolvedValue(undefined);
    jest.spyOn(RpcUtils, 'getHeadTime').mockImplementation(async (uri) => (down.has(uri) ? undefined : Date.now()));
    (global as any).fetch = jest.fn(async (node: string, { body }: { body: string }) => {
      const { method } = JSON.parse(body);
      asked.push({ node, method });
      if (down.has(node)) return { ok: false, statusText: 'Bad Gateway' };
      const result = method.endsWith('get_dynamic_global_properties') ? properties : { name: 'pixtopia' };
      return { ok: true, json: async () => ({ id: 1, jsonrpc: '2.0', result }) };
    });
  });

  afterEach(() => {
    (global as any).fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('reads from another node', async () => {
    await expect(HiveTxUtils.getData('condenser_api.get_thing', [])).resolves.toEqual({ name: 'pixtopia' });
    expect(asked.map(({ node }) => node)).toEqual([FIRST.uri, SECOND.uri]);
  });

  it('makes a transaction from another node, and sends it there once', async () => {
    const result = await HiveTxUtils.createSignAndBroadcastTransaction([vote], key);
    expect(result!.tx_id).toMatch(/^[0-9a-f]{40}$/);
    const sent = asked.filter(({ method }) => method.includes('broadcast'));
    expect(sent).toEqual([{ node: SECOND.uri, method: 'condenser_api.broadcast_transaction' }]);
  });

  it('never sends twice: with no answer to a transaction, it may have gone through', async () => {
    down.clear();
    const answer = (global as any).fetch.getMockImplementation();
    (global as any).fetch.mockImplementation(async (node: string, request: { body: string }) => {
      if (request.body.includes('broadcast')) down.add(node);
      return answer(node, request);
    });
    await expect(HiveTxUtils.createSignAndBroadcastTransaction([vote], key)).rejects.toThrow(
      'html_popup_broadcast_outcome_unknown',
    );
    expect(asked.filter(({ method }) => method.includes('broadcast'))).toHaveLength(1);
  });
});

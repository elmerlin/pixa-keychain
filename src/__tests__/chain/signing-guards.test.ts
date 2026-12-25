/**
 * @jest-environment node
 */
// jsdom has its own Uint8Array, which the key libraries don't recognise.
import BgdAccountsUtils from '@background/utils/accounts.utils';
import { PrivateKey, PublicKey, config } from 'hive-tx';
import EncryptUtils from 'src/popup/hive/utils/encrypt.utils';
import LocalStorageUtils from 'src/utils/localStorage.utils';
import { KeychainRequestTypes } from '@interfaces/keychain.interface';
import { DialogCommand } from '@reference-data/dialog-message-key.enum';
import { readCommentOptions } from 'src/utils/comment-options.utils';
import {
  approvalFor,
  approvalLabel,
  approvalWords,
  isWhitelisted,
} from 'src/utils/preferences.utils';
import AccountUtils from 'src/popup/hive/utils/account.utils';
import { describeOperations } from 'src/dialog/utils/operation-summary.utils';
import schemas, {
  commonRequestParams,
} from 'src/content-scripts/web-interface/input-validation';
import { broadcastSavings } from '@background/requests/operations/ops/savings';
import { performOperation } from '@background/requests/operations';
import { RequestsHandler } from '@background/requests/request-handler';
import { RequestTracker } from '@background/requests/request-tracker';
import { SavingsUtils } from 'src/popup/hive/utils/savings.utils';
import { decode } from '@hiveio/hive-js/lib/auth/memo';
import {
  decode as decodeChecked,
  encode as encodeChecked,
} from 'src/utils/memo.utils';

const ByteBuffer = require('bytebuffer');
const serializer = require('hive-tx/helpers/serializer');

// Test vectors that control nothing on chain.
const MEMO_WIF = '5HpPhmdbzjtG4naiVj5CY96x13cxhJAkUJkjzYpnMeX2DQdLP3A';
const MEMO_PUB = 'PIX5JdKMoD7p18Bac4FdCBmVyAzL7o7qKvtjM6hskn3wFW2ndEqnC';
const KEY_A = 'PIX8RrW2Q65qHr3NULhsbmYArGUK1JnDpxzfao99JXbXjxbER5aEo';
const KEY_B = 'PIX89L4B5EgYwhGv3794kEgq7bteLMgWj1vXefEyBrr7vrXrYeSKB';
const KEY_C = 'PIX5JdKMoD7p18Bac4FdCBmVyAzL7o7qKvtjM6hskn3wFW2ndEqnC';

const bytes = (transaction: unknown) => {
  const buffer = new ByteBuffer(
    ByteBuffer.DEFAULT_CAPACITY,
    ByteBuffer.LITTLE_ENDIAN,
  );
  serializer.Transaction(buffer, transaction);
  buffer.flip();
  return Buffer.from(buffer.toBuffer()).toString('hex');
};
const transaction = (operation: unknown) => ({
  ref_block_num: 1,
  ref_block_prefix: 2,
  expiration: '2026-12-01T00:00:00',
  operations: [operation],
  extensions: [],
});

describe('what gets signed is what was reviewed', () => {
  const recurrent = (recurrence: unknown, executions: unknown = 2) => [
    'recurrent_transfer',
    {
      from: 'alice',
      to: 'bob',
      amount: '1.000 PIXA',
      memo: '',
      recurrence,
      executions,
      extensions: [],
    },
  ];

  it('refuses a number that would wrap around its type', () => {
    expect(() => bytes(transaction(recurrent(65560)))).toThrow('uint16');
    expect(() => bytes(transaction(recurrent(24, -1)))).toThrow('uint16');
    expect(() => bytes(transaction(recurrent(24.5)))).toThrow('uint16');
    expect(() => bytes(transaction(recurrent(24)))).not.toThrow();
  });

  describe('64-bit numbers', () => {
    const removal = (id: unknown) =>
      transaction([
        'remove_proposal',
        { proposal_owner: 'alice', proposal_ids: [id], extensions: [] },
      ]);
    it('refuses one too long for 64 bits', () => {
      expect(() => bytes(removal('18446744073709551617'))).toThrow('int64');
      expect(() => bytes(removal('9223372036854775808'))).toThrow('int64');
    });
    it('refuses anything that is not a whole number', () => {
      for (const id of [1.5, '1.5', 'x', null, { low: 1, high: 0 }]) {
        expect(() => bytes(removal(id))).toThrow('int64');
      }
    });
    it('takes a number or the same number written out', () => {
      expect(bytes(removal('7'))).toBe(bytes(removal(7)));
    });
    const removals = (ids: unknown[]) =>
      transaction([
        'remove_proposal',
        { proposal_owner: 'alice', proposal_ids: ids, extensions: [] },
      ]);
    it('signs proposal IDs in the chain\'s order, however they were listed', () => {
      expect(bytes(removals([3, 10, 2]))).toBe(bytes(removals([2, 3, 10])));
    });
    it('refuses the same proposal twice', () => {
      expect(() => bytes(removals([2, 2]))).toThrow('twice');
    });
  });

  describe('dates', () => {
    const at = (expiration: unknown) => ({
      ...transaction(['delete_comment', { author: 'alice', permlink: 'p' }]),
      expiration,
    });
    it.each([
      ['past the end of its range', '2107-01-01T00:00:00'],
      ['that does not exist', '2026-02-31T00:00:00'],
      ['written any other way', '12/12/2023'],
      ['with a time zone', '2026-12-01T00:00:00Z'],
      ['missing', undefined],
    ])('refuses one %s', (_, date) => {
      expect(() => bytes(at(date))).toThrow('date');
    });
    it('takes a real one', () => {
      expect(() => bytes(at('2026-12-01T00:00:00'))).not.toThrow();
    });
  });

  describe('public keys', () => {
    const bs58 = require('bs58');
    const { ripemd160 } = require('hive-tx/helpers/crypto');
    const encoded = (key: Buffer, checksum?: Buffer) =>
      `PIX${bs58.encode(
        Buffer.concat([key, checksum ?? ripemd160(key).slice(0, 4)]),
      )}`;
    const real = PublicKey.from(KEY_A).key as Buffer;
    const stop = (block_signing_key: unknown) =>
      transaction([
        'witness_update',
        {
          owner: 'alice',
          url: '',
          block_signing_key,
          props: {
            account_creation_fee: '0.000 PIXA',
            maximum_block_size: 65536,
            pxs_interest_rate: 0,
          },
          fee: '0.000 PIXA',
        },
      ]);

    it.each([
      ['longer than a key, with extra bytes meant for the next field', () => encoded(Buffer.concat([real, Buffer.from('extra')]))],
      ['shorter than a key', () => encoded(real.subarray(0, 20))],
      ['with a wrong checksum', () => encoded(real, Buffer.from([1, 2, 3, 4]))],
      ['not on the curve', () => encoded(Buffer.concat([Buffer.from([2]), Buffer.alloc(32, 0xff)]))],
      ['from another chain', () => KEY_A.replace('PIX', 'STM')],
      ['that starts like the empty key', () => encoded(Buffer.concat([real, Buffer.alloc(7)])).replace(/^PIX.{4}/, 'PIX1111')],
      ['that is not text', () => 12345],
    ])('refuses one %s', (_, key) => {
      expect(() => bytes(stop(key()))).toThrow();
    });

    it('takes a real key, and the empty key only exactly', () => {
      expect(() => bytes(stop(KEY_A))).not.toThrow();
      expect(() =>
        bytes(stop(`PIX1111111111111111111111111111111114T1Anm`)),
      ).not.toThrow();
    });

    it('reads as stopping a witness only for exactly the empty key', () => {
      (globalThis as any).chrome.i18n.getMessage = jest.fn(
        (key: string) => key,
      );
      const titleOf = (key: string) =>
        describeOperations(stop(key).operations, 'alice')[0].title;
      expect(titleOf('PIX1111111111111111111111111111111114T1Anm')).toBe(
        'dialog_op_witness_stop',
      );
      expect(titleOf(`PIX${'1'.repeat(45)}abc`)).toBe('dialog_op_witness_update');
    });
  });

  it('refuses an operation name that only exists on every object', () => {
    for (const name of ['toString', 'constructor', '__proto__']) {
      expect(() => bytes(transaction([name, {}]))).toThrow('No serializer');
    }
  });

  describe('authorities', () => {
    const update = (posting: object) =>
      transaction([
        'account_update',
        {
          account: 'alice',
          posting,
          memo_key: KEY_C,
          json_metadata: '',
        },
      ]);
    const authority = (
      account_auths: [string, number][],
      key_auths: [string, number][],
    ) => ({ weight_threshold: 1, account_auths, key_auths });

    it('are signed in the chain\'s order, however they were listed', () => {
      expect(
        bytes(
          update(
            authority(
              [['carol', 1], ['bob', 1]],
              [[KEY_A, 1], [KEY_B, 1], [KEY_C, 1]],
            ),
          ),
        ),
      ).toBe(
        bytes(
          update(
            authority(
              [['bob', 1], ['carol', 1]],
              [[KEY_C, 1], [KEY_B, 1], [KEY_A, 1]],
            ),
          ),
        ),
      );
    });

    it('refuse the same name or key twice', () => {
      expect(() =>
        bytes(update(authority([['bob', 1], ['bob', 2]], []))),
      ).toThrow('twice');
      expect(() =>
        bytes(update(authority([], [[KEY_A, 1], [KEY_A, 2]]))),
      ).toThrow('twice');
    });
  });

  it('signs who a custom_json needs in the chain\'s order', () => {
    const custom = (names: string[]) =>
      transaction([
        'custom_json',
        { required_auths: [], required_posting_auths: names, id: 'x', json: '{}' },
      ]);
    expect(bytes(custom(['carol', 'bob']))).toBe(bytes(custom(['bob', 'carol'])));
    expect(() => bytes(custom(['bob', 'bob']))).toThrow('twice');
  });

  it('refuses a list that is really some text', () => {
    const removal = transaction([
      'remove_proposal',
      { proposal_owner: 'alice', proposal_ids: '12', extensions: [] },
    ]);
    expect(() => bytes(removal)).toThrow('list');
  });

  it('refuses an amount with anything else in it', () => {
    const transfer = (amount: string) =>
      transaction(['transfer', { from: 'alice', to: 'bob', amount, memo: '' }]);
    expect(() => bytes(transfer('1.000abc PIXA'))).toThrow('amount');
    expect(() => bytes(transfer('1.000 PIXA extra'))).toThrow('amount');
    expect(() => bytes(transfer('-1.000 PIXA'))).toThrow('amount');
  });

  it('refuses a vote strength that would wrap around', () => {
    const vote = (weight: number) =>
      transaction([
        'vote',
        { voter: 'alice', author: 'bob', permlink: 'p', weight },
      ]);
    expect(() => bytes(vote(65536 + 100))).toThrow('int16');
    expect(() => bytes(vote(-10000))).not.toThrow();
  });

  it('refuses anything but true or false as a flag', () => {
    const witnessVote = (approve: unknown) =>
      transaction([
        'account_witness_vote',
        { account: 'alice', witness: 'bob', approve },
      ]);
    expect(() => bytes(witnessVote('false'))).toThrow('boolean');
    expect(() => bytes(witnessVote(1))).toThrow('boolean');
    expect(bytes(witnessVote(true))).not.toBe(bytes(witnessVote(false)));
  });

  it('refuses an amount with more decimals than the asset has', () => {
    const transfer = (amount: string) =>
      transaction([
        'transfer',
        { from: 'alice', to: 'bob', amount, memo: '' },
      ]);
    expect(() => bytes(transfer('1.0005 PIXA'))).toThrow('decimals');
    expect(() => bytes(transfer('1.000 PIXA'))).not.toThrow();
    expect(() => bytes(transfer('9007199254740993.000 PIXA'))).toThrow(
      'amount',
    );
  });

  describe('a null optional field', () => {
    const update = (memo_key?: string | null) =>
      transaction([
        'account_update2',
        {
          account: 'alice',
          ...(memo_key === undefined ? {} : { memo_key }),
          json_metadata: '',
          posting_json_metadata: '',
          extensions: [],
        },
      ]);

    it('signs the same as leaving it out', () => {
      expect(bytes(update(null))).toBe(bytes(update()));
    });

    it('never signs the same as replacing the key', () => {
      const nullKey = `${config.address_prefix}1111111111111111111111111111111114T1Anm`;
      expect(bytes(update(null))).not.toBe(bytes(update(nullKey)));
    });

    it('is reviewed as leaving it out', () => {
      const [withNull] = describeOperations(update(null).operations, 'alice');
      const [withKey] = describeOperations(update(KEY_A).operations, 'alice');
      expect(withNull.rows.some((r) => r.value.includes('PIX'))).toBe(false);
      expect(withKey.rows.some((r) => r.value === KEY_A)).toBe(true);
    });
  });
});

describe('authority changes', () => {
  const authority = (key_auths: [string, number][] = [[KEY_A, 1]]) => ({
    weight_threshold: 1,
    account_auths: [] as [string, number][],
    key_auths,
  });
  const account = () =>
    ({
      name: 'alice',
      active: authority(),
      posting: authority(),
      memo_key: KEY_C,
    }) as never;

  it.each([0, -1, 65536, 1.5, NaN])(
    'never turns a weight of %s into control of the account',
    async (weight) => {
      await expect(
        AccountUtils.processAuthorityUpdate(account(), 'active', 'mallory', weight),
      ).rejects.toThrow('bgd_ops_authority_weight_invalid');
      await expect(
        AccountUtils.processKeyAuthorityUpdate(account(), 'active', KEY_B, weight),
      ).rejects.toThrow('bgd_ops_authority_weight_invalid');
    },
  );

  it('signs exactly the weight that was approved', async () => {
    const { active } = await AccountUtils.processAuthorityUpdate(
      account(),
      'active',
      'bob',
      3,
    );
    expect(active!.account_auths).toEqual([['bob', 3]]);
  });

  it('leaves out the role nobody asked about', async () => {
    const posting = await AccountUtils.processAuthorityUpdate(
      account(),
      'posting',
      'bob',
      1,
    );
    expect(posting.active).toBeUndefined();
    expect(posting.posting!.account_auths).toEqual([['bob', 1]]);
    const active = await AccountUtils.processKeyAuthorityUpdate(
      account(),
      'active',
      KEY_B,
      1,
    );
    expect(active.posting).toBeUndefined();
    const removed = await AccountUtils.processKeyAuthorityRemoval(
      account(),
      'posting',
      KEY_A,
    );
    expect(removed.active).toBeUndefined();
  });

  it('orders keys by their bytes, as the chain does', async () => {
    const { posting } = await AccountUtils.processKeyAuthorityUpdate(
      account(),
      'posting',
      KEY_B,
      1,
    );
    const keys = posting!.key_auths.map(([key]) => key as string);
    const inChainOrder = [KEY_A, KEY_B].sort((a, b) =>
      Buffer.compare(PublicKey.from(a).key, PublicKey.from(b).key),
    );
    expect(keys).toEqual(inChainOrder);
  });

  describe('the update a site asks for', () => {
    const request = (change: object) => ({
      username: 'alice',
      role: 'Posting',
      ...change,
    });
    beforeEach(() => {
      jest
        .spyOn(AccountUtils, 'getExtendedAccount')
        .mockImplementation(async () => account());
    });
    afterEach(() => jest.restoreAllMocks());

    it('holds only the role that was asked about', async () => {
      const [name, update] = await AccountUtils.getAuthorityChangeOperation(
        request({
          type: 'addAccountAuthority',
          authorizedUsername: 'bob',
          weight: 1,
        }) as never,
      );
      expect(name).toBe('account_update');
      expect(update.active).toBeUndefined();
      expect(update.owner).toBeUndefined();
      expect(update.posting!.account_auths).toEqual([['bob', 1]]);
    });

    it('is shown with who can act, and how much each one counts', async () => {
      (globalThis as any).chrome.i18n.getMessage = jest.fn(
        (key: string, values?: string[]) => [key, ...(values ?? [])].join(' '),
      );
      const operation = await AccountUtils.getAuthorityChangeOperation(
        request({
          type: 'addAccountAuthority',
          authorizedUsername: 'bob',
          weight: 2,
        }) as never,
      );
      const [summary] = describeOperations([operation], 'alice');
      expect(summary.understood).toBe(true);
      expect(JSON.stringify(summary.rows)).toContain(
        `dialog_op_holders 1 @bob (2), ${KEY_A} (1)`,
      );
    });

    it('never leaves nobody able to use the role', async () => {
      await expect(
        AccountUtils.getAuthorityChangeOperation(
          request({
            type: 'removeKeyAuthority',
            authorizedKey: KEY_A,
          }) as never,
        ),
      ).rejects.toThrow('bgd_ops_authority_lockout');
    });

    it('is read as not understood when the threshold is out of reach', () => {
      const [summary] = describeOperations(
        [
          [
            'account_update',
            {
              account: 'alice',
              posting: {
                weight_threshold: 5,
                account_auths: [['bob', 1]],
                key_auths: [],
              },
              memo_key: KEY_C,
              json_metadata: '',
            },
          ],
        ],
        'alice',
      );
      expect(summary.understood).toBe(false);
    });
  });
});

describe('memos', () => {
  const bs58 = require('bs58');
  const offCurve = Buffer.concat([Buffer.from([2]), Buffer.alloc(32, 0xff)]);
  const { ripemd160 } = require('hive-tx/helpers/crypto');
  const encodedKey = (key: Buffer) =>
    `PIX${bs58.encode(Buffer.concat([key, ripemd160(key).slice(0, 4)]))}`;

  it('still encrypts and decrypts between real keys', () => {
    const sealed = encodeChecked(MEMO_WIF, MEMO_PUB, '#hello');
    expect(sealed).not.toContain('hello');
    expect(decodeChecked(MEMO_WIF, sealed)).toBe('#hello');
  });

  it('leaves a memo that was never encrypted alone', () => {
    expect(decodeChecked(MEMO_WIF, 'plain')).toBe('plain');
  });

  it('never uses a key to encrypt to something that is not on the curve', () => {
    expect(() =>
      encodeChecked(MEMO_WIF, encodedKey(offCurve), '#hello'),
    ).toThrow('public key');
  });

  it('never uses a key to read a message from something that is not on the curve', () => {
    const sealed = encodeChecked(MEMO_WIF, MEMO_PUB, '#hello');
    const bytes = Buffer.from(bs58.decode(sealed.slice(1)));
    const forged = `#${bs58.encode(
      Buffer.concat([offCurve, bytes.subarray(33)]),
    )}`;
    expect(() => decodeChecked(MEMO_WIF, forged)).toThrow();
  });
});

describe('reviews show every field that does something', () => {
  const titles = (operation: unknown) =>
    describeOperations([operation], 'alice')[0];
  beforeEach(() => {
    (globalThis as any).chrome.i18n.getMessage = jest.fn(
      (key: string, values?: string[]) => [key, ...(values ?? [])].join(' '),
    );
  });
  const proposalUpdate = (extensions: unknown[]) => [
    'update_proposal',
    {
      proposal_id: 1,
      creator: 'alice',
      daily_pay: '1.000 PXS',
      subject: 's',
      permlink: 'p',
      extensions,
    },
  ];

  it('a new end date on a proposal', () => {
    const summary = titles(
      proposalUpdate([[1, { end_date: '2027-01-01T00:00:00' }]]),
    );
    expect(summary.understood).toBe(true);
    expect(JSON.stringify(summary.rows)).toContain('2027-01-01T00:00:00');
  });

  it('calls any other extension on a proposal unreadable', () => {
    expect(titles(proposalUpdate([[0, {}]])).understood).toBe(false);
    expect(
      titles([
        'create_proposal',
        {
          creator: 'alice',
          receiver: 'bob',
          daily_pay: '1.000 PXS',
          subject: 's',
          permlink: 'p',
          start_date: '2027-01-01T00:00:00',
          end_date: '2027-02-01T00:00:00',
          extensions: [[0, {}]],
        },
      ]).understood,
    ).toBe(false);
  });

  it('what becoming or stopping as a witness costs and sets', () => {
    const shown = JSON.stringify(
      titles([
        'witness_update',
        {
          owner: 'alice',
          url: '',
          block_signing_key: 'PIX1111111111111111111111111111111114T1Anm',
          props: {
            account_creation_fee: '3.000 PIXA',
            maximum_block_size: 65536,
            pxs_interest_rate: 100,
          },
          fee: '9.000 PIXA',
        },
      ]).rows,
    );
    expect(shown).toContain('9.000 PIXA');
    expect(shown).toContain('3.000 PIXA');
  });

  it('that a power down route arrives as power', () => {
    const route = (auto_vest: boolean) =>
      JSON.stringify(
        titles([
          'set_withdraw_vesting_route',
          { from_account: 'alice', to_account: 'bob', percent: 100, auto_vest },
        ]).rows,
      );
    expect(route(true)).toContain('dialog_op_arrives_as_power');
    expect(route(false)).not.toContain('dialog_op_arrives_as_power');
  });
});

describe('a new account', () => {
  it('shows everyone who gets control of it, not just its owner', () => {
    (globalThis as any).chrome.i18n.getMessage = jest.fn(
      (key: string, values?: string[]) => [key, ...(values ?? [])].join(' '),
    );
    const single = (key: string) => ({
      weight_threshold: 1,
      account_auths: [],
      key_auths: [[key, 1]],
    });
    const [summary] = describeOperations(
      [
        [
          'create_claimed_account',
          {
            creator: 'alice',
            new_account_name: 'newname',
            owner: single(KEY_A),
            active: single(KEY_B),
            posting: single(KEY_C),
            memo_key: MEMO_PUB,
            json_metadata: '',
            extensions: [],
          },
        ],
      ],
      'alice',
    );
    const shown = JSON.stringify(summary.rows);
    expect(summary.understood).toBe(true);
    for (const key of [KEY_A, KEY_B, KEY_C]) expect(shown).toContain(key);
    expect(shown).toContain('dialog_op_memo_key');
  });
});

describe('who an approval is for', () => {
  const wif = '5KfnbiZsWVWWuudbko42sSUgjm38woJZ1hqo9CtU1z6zkpCZMVS';
  const send = () =>
    jest.spyOn(chrome.tabs, 'sendMessage').mockImplementation(() => undefined as never);
  afterEach(() => jest.restoreAllMocks());

  it('is whoever asked for that request, not whichever was saved last', () => {
    const sSend = send();
    const handler = new RequestsHandler();
    // Someone else's request was the last one saved.
    handler.data = {
      confirmed: false,
      isWaitingForConfirmation: false,
      frameId: 9,
      documentId: 'other-document',
      documentToken: 'other-token',
      key: 'other-key',
      accounts: [{ name: 'alice', keys: { memo: wif, memoPubkey: MEMO_PUB } }] as never,
    };
    handler.useApproved({
      type: 'decode',
      username: 'alice',
      method: 'Memo',
      request_id: 1,
      replyTo: { frameId: 0, documentId: 'my-document', documentToken: 'my-token' },
    } as never);
    expect(handler.data.key).toBe(wif);
    handler.answer(2, { command: 'x', msg: { data: { replyTo: {}, username: 'alice' } } });
    expect(sSend).toHaveBeenCalledWith(
      2,
      {
        documentToken: 'my-token',
        message: { command: 'x', msg: { data: { username: 'alice' } } },
      },
      { documentId: 'my-document' },
      expect.any(Function),
    );
  });

  it('after unlocking, is whoever asked for the request picked up again', () => {
    const handler = new RequestsHandler();
    // Someone else's request was the last one saved while the password was being checked.
    handler.data = {
      confirmed: false,
      isWaitingForConfirmation: false,
      frameId: 9,
      documentId: 'other-document',
      documentToken: 'other-token',
    };
    handler.replyToWhoeverAsked({
      request_id: 1,
      replyTo: { frameId: 0, documentId: 'my-document', documentToken: 'my-token' },
    } as never);
    expect(handler.data.documentToken).toBe('my-token');
    expect(handler.data.documentId).toBe('my-document');
  });

  it('has no key if that account has none for the role', () => {
    const handler = new RequestsHandler();
    handler.data = {
      confirmed: false,
      isWaitingForConfirmation: false,
      key: 'other-key',
      accounts: [{ name: 'alice', keys: { posting: wif } }] as never,
    };
    handler.useApproved({
      type: 'decode',
      username: 'alice',
      method: 'Memo',
      request_id: 1,
    } as never);
    expect(handler.data.key).toBeUndefined();
  });
});

describe('a request that fails unexpectedly', () => {
  it('still gets an answer', async () => {
    (globalThis as any).chrome.i18n.getMessage = jest.fn((key: string) => key);
    const answers: any[] = [];
    jest
      .spyOn(chrome.tabs, 'sendMessage')
      .mockImplementation(((_: number, message: any) => {
        answers.push(message);
      }) as never);
    jest
      .spyOn(chrome.runtime, 'sendMessage')
      .mockImplementation((() => undefined) as never);
    const handler = new RequestsHandler();
    handler.data.key = 'not-a-key';
    // No expiration, so this fails before it gets anywhere near signing.
    await performOperation(
      handler,
      {
        type: KeychainRequestTypes.signTx,
        username: 'alice',
        method: 'Posting',
        tx: null,
        request_id: 7,
      } as never,
      2,
      'site.test',
      false,
    );
    const answer = answers.find((a) => a.message?.msg?.request_id === 7);
    expect(answer.message.msg.success).toBe(false);
    jest.restoreAllMocks();
  });
});

describe('saved accounts that can not be read', () => {
  afterEach(() => jest.restoreAllMocks());
  it('are not treated as none, so nothing gets saved over them', async () => {
    jest
      .spyOn(LocalStorageUtils, 'getValueFromLocalStorage')
      .mockResolvedValue('something encrypted' as never);
    jest.spyOn(EncryptUtils, 'decryptToJson').mockResolvedValue(null as never);
    await expect(AccountUtils.getAccountsToAddTo('wrong')).rejects.toThrow(
      'read the saved accounts',
    );
  });
  it('are none if there really are none', async () => {
    jest
      .spyOn(LocalStorageUtils, 'getValueFromLocalStorage')
      .mockResolvedValue(undefined as never);
    await expect(AccountUtils.getAccountsToAddTo('any')).resolves.toEqual([]);
  });
});

describe('a backup', () => {
  const key = (role: string) => PrivateKey.fromLogin('alice', 'not-a-real-password', role);
  const pub = (role: string) => key(role).createPublic().toString();
  const authority = (role: string) => ({
    weight_threshold: 1,
    account_auths: [],
    key_auths: [[pub(role), 1]],
  });
  const backup = (name = 'alice') => ({
    name,
    keys: {
      active: key('active').toString(),
      activePubkey: pub('active'),
      posting: key('posting').toString(),
      postingPubkey: pub('posting'),
    },
  });
  afterEach(() => jest.restoreAllMocks());

  it('keeps everything when no key holds the owner role', async () => {
    jest.spyOn(AccountUtils, 'getExtendedAccounts').mockResolvedValue([
      { name: 'alice', owner: authority('owner') },
    ] as never);
    const { accounts, removed } = await BgdAccountsUtils.withoutOwnerKeys([backup()]);
    expect(removed).toBe(false);
    expect(accounts).toEqual([backup()]);
  });

  it('takes out a key that also holds the owner role', async () => {
    jest.spyOn(AccountUtils, 'getExtendedAccounts').mockResolvedValue([
      { name: 'alice', owner: authority('active') },
    ] as never);
    const { accounts, removed } = await BgdAccountsUtils.withoutOwnerKeys([backup()]);
    expect(removed).toBe(true);
    expect(accounts[0].keys.active).toBeUndefined();
    expect(accounts[0].keys.activePubkey).toBeUndefined();
    expect(accounts[0].keys.posting).toBe(key('posting').toString());
  });

  it('leaves out an account with nothing left', async () => {
    jest.spyOn(AccountUtils, 'getExtendedAccounts').mockResolvedValue([
      {
        name: 'alice',
        owner: {
          weight_threshold: 1,
          account_auths: [],
          key_auths: [[pub('active'), 1], [pub('posting'), 1]],
        },
      },
    ] as never);
    const { accounts } = await BgdAccountsUtils.withoutOwnerKeys([backup()]);
    expect(accounts).toEqual([]);
  });

  it('stops if the accounts can not be checked', async () => {
    jest.spyOn(AccountUtils, 'getExtendedAccounts').mockRejectedValue(new Error('offline'));
    await expect(BgdAccountsUtils.withoutOwnerKeys([backup()])).rejects.toThrow('offline');
  });
});

describe('what a document has asked for', () => {
  it('moves on to the newest request, and never back to one it replaced', () => {
    expect(RequestTracker.isLatest('doc', 1)).toBe(true);
    RequestTracker.accept('doc', 1);
    RequestTracker.accept('doc', 2);
    expect(RequestTracker.isLatest('doc', 1)).toBe(false);
    expect(RequestTracker.isLatest('doc', 2)).toBe(true);
    expect(RequestTracker.isSending('doc')).toBe(false);
    RequestTracker.startSending('doc');
    expect(RequestTracker.isSending('doc')).toBe(true);
    expect(RequestTracker.isSending('another')).toBe(false);
    RequestTracker.finishSending('doc');
    expect(RequestTracker.isSending('doc')).toBe(false);
    // A request that was replaced stays replaced once the one that replaced it has gone.
    expect(RequestTracker.isLatest('doc', 1)).toBe(false);
    expect(RequestTracker.isLatest('doc', 2)).toBe(true);
    RequestTracker.accept('doc', 3);
    expect(RequestTracker.isLatest('doc', 3)).toBe(true);
  });

  it('knows the one request the wallet is on, from any page', () => {
    RequestTracker.accept('page-a', 1);
    expect(RequestTracker.isCurrent('page-a', 1)).toBe(true);
    RequestTracker.accept('page-b', 7);
    expect(RequestTracker.isCurrent('page-a', 1)).toBe(false);
    // Still the latest from its own page, but not what the wallet is on.
    expect(RequestTracker.isLatest('page-a', 1)).toBe(true);
    expect(RequestTracker.isCurrent('page-b', 7)).toBe(true);
  });

  it('says which request was replaced, and whether its page has its answer', () => {
    RequestTracker.clear();
    expect(RequestTracker.accept('page-a', 1, { tab: 3 })).toBeNull();
    const replaced = RequestTracker.accept('page-b', 1, { tab: 4 });
    expect(replaced).toEqual(expect.objectContaining({ token: 'page-a', requestId: 1, tab: 3 }));
    expect(replaced!.answered).toBeFalsy();
    // Every answer goes through answerTo, which marks it.
    jest.spyOn(chrome.tabs, 'sendMessage').mockImplementation();
    RequestsHandler.answerTo(4, { documentToken: 'page-b' }, { command: DialogCommand.ANSWER_REQUEST, msg: { request_id: 1 } });
    expect(RequestTracker.accept('page-c', 1)!.answered).toBe(true);
    RequestTracker.clear();
  });

  it('starts nothing more for a request whose page has its answer', async () => {
    RequestTracker.clear();
    await RequestTracker.restored();
    RequestTracker.accept('page', 1);
    expect(RequestTracker.isOpen('page', 1)).toBe(true);
    RequestTracker.answered('page', 1);
    expect(RequestTracker.isOpen('page', 1)).toBe(false);
    // Still the one the wallet is on, so its window can still show how it ended.
    expect(RequestTracker.isCurrent('page', 1)).toBe(true);
    RequestTracker.clear();
  });

  it('never saves over the current request with one it replaced', async () => {
    const save = jest
      .spyOn(LocalStorageUtils, 'saveValueInLocalStorage')
      .mockResolvedValue(undefined as never);
    const replaced = new RequestsHandler();
    replaced.data = { documentToken: 'doc', request_id: 4, confirmed: false, isWaitingForConfirmation: false };
    RequestTracker.accept('doc', 5);
    await replaced.saveInLocalStorage();
    expect(save).not.toHaveBeenCalled();
    replaced.data.request_id = 5;
    await replaced.saveInLocalStorage();
    expect(save).toHaveBeenCalledTimes(1);
    save.mockRestore();
    RequestTracker.clear();
  });
});

describe('a savings memo starting with #', () => {
  const request = {
    username: 'alice',
    to: 'alice',
    amount: '1.000',
    currency: 'PXS',
    memo: '#private',
    request_id: 1,
  } as any;
  const handler = (memoKey?: string) =>
    ({
      data: { key: 'activeWif' },
      getUserPrivateKey: () => memoKey,
    }) as unknown as RequestsHandler;
  beforeEach(() => {
    (globalThis as any).chrome.i18n.getMessage = jest.fn((key) => String(key));
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(['deposit', 'withdraw'] as const)(
    'is encrypted before it reaches the chain on a %s',
    async (operation) => {
      jest
        .spyOn(AccountUtils, 'getExtendedAccount')
        .mockResolvedValue({ memo_key: MEMO_PUB } as never);
      const send = jest
        .spyOn(SavingsUtils, operation)
        .mockResolvedValue({ tx_id: 'abc' } as never);
      await broadcastSavings(handler(MEMO_WIF), { ...request, operation });
      const sent = send.mock.calls[0][5] as string;
      expect(sent).not.toContain('private');
      expect(sent.startsWith('#')).toBe(true);
      expect(decode(MEMO_WIF, sent)).toBe('#private');
    },
  );

  it('stops the transaction when there is no memo key', async () => {
    const send = jest.spyOn(SavingsUtils, 'deposit');
    const result = await broadcastSavings(handler(), {
      ...request,
      operation: 'deposit',
    });
    expect(send).not.toHaveBeenCalled();
    expect(result.msg.success).toBe(false);
  });
});

describe('what a site can ask for', () => {
  const valid = (type: keyof typeof schemas, request: object) =>
    schemas[type]
      .append(commonRequestParams)
      .validate({ type, request_id: 1, ...request }).error === undefined;
  const authorityRequest = {
    username: 'alice',
    authorizedUsername: 'bob',
    role: 'Active',
    method: 'Active',
  };

  it.each([0, -1, 65536])('refuses an authority weight of %s', (weight) => {
    expect(
      valid('addAccountAuthority' as never, { ...authorityRequest, weight }),
    ).toBe(false);
  });

  it('accepts a normal authority weight', () => {
    expect(
      valid('addAccountAuthority' as never, { ...authorityRequest, weight: 1 }),
    ).toBe(true);
  });

  it.each([10001, -10001, 0.5])('refuses a vote strength of %s', (weight) => {
    expect(
      valid('vote' as never, {
        username: 'alice',
        author: 'bob',
        permlink: 'p',
        weight,
      }),
    ).toBe(false);
  });

  describe('reward settings on a post', () => {
    const post = {
      username: 'alice',
      permlink: 'my-post',
      title: 'Title',
      body: 'Body',
      parent_perm: 'art',
      json_metadata: '{}',
    };
    const options = (change: object = {}) =>
      JSON.stringify({ author: 'alice', permlink: 'my-post', ...change });

    it('accepts none', () => {
      expect(valid('post' as never, { ...post, comment_options: '' })).toBe(true);
    });
    it('accepts ones about this post', () => {
      expect(
        valid('post' as never, { ...post, comment_options: options() }),
      ).toBe(true);
    });
    it.each([
      ['another author', options({ author: 'mallory' })],
      ['another post', options({ permlink: 'other' })],
      ['anything unreadable', 'not json'],
      ['nothing useful', 'null'],
    ])('refuses %s', (_, comment_options) => {
      expect(valid('post' as never, { ...post, comment_options })).toBe(false);
    });
    it('shows who else gets paid', () => {
      (globalThis as any).chrome.i18n.getMessage = jest.fn(
        (key: string, values?: string[]) => [key, ...(values ?? [])].join(' '),
      );
      const read = readCommentOptions(
        options({
          max_accepted_payout: '1000000.000 PXS',
          percent_pxs: 10000,
          allow_votes: true,
          allow_curation_rewards: true,
          extensions: [
            [0, { beneficiaries: [{ account: 'mallory', weight: 10000 }] }],
          ],
        }),
        'alice',
        'my-post',
      );
      const [summary] = describeOperations(
        [['comment_options', read]],
        'alice',
      );
      expect(summary.understood).toBe(true);
      expect(JSON.stringify(summary.rows)).toContain('mallory');
    });
  });
});

describe('saved approvals', () => {
  const vote = ['vote', { voter: 'alice', author: 'bob', permlink: 'p', weight: 100 }];
  const follow = [
    'custom_json',
    {
      id: 'follow',
      required_auths: [],
      required_posting_auths: ['alice'],
      json: JSON.stringify(['follow', { follower: 'alice', following: 'bob', what: ['blog'] }]),
    },
  ];
  const unreadable = [
    'custom_json',
    {
      id: 'rc',
      required_auths: [],
      required_posting_auths: ['alice'],
      json: '[]',
    },
  ];
  const rewards = [
    'comment_options',
    {
      author: 'alice',
      permlink: 'p',
      max_accepted_payout: '1000000.000 PXS',
      percent_pxs: 10000,
      allow_votes: true,
      allow_curation_rewards: true,
      extensions: [[0, { beneficiaries: [{ account: 'mallory', weight: 10000 }] }]],
    },
  ];
  const signTx = (operations: unknown[], method = 'Posting') =>
    ({
      type: KeychainRequestTypes.signTx,
      username: 'alice',
      method,
      tx: { operations },
    }) as never;
  const broadcast = (operations: unknown[], method = 'Posting') =>
    ({
      type: KeychainRequestTypes.broadcast,
      username: 'alice',
      method,
      operations,
    }) as never;
  const rpc = { uri: 'https://node.test', testnet: false };
  const saved = (approval: string) =>
    ({ alice: { 'site.test': { [approval]: true } } }) as never;

  beforeEach(() => {
    (globalThis as any).chrome.i18n.getMessage = jest.fn(
      (key: string, values?: string[]) => [key, ...(values ?? [])].join(' '),
    );
  });

  it('covers only the kinds of operation that were approved', () => {
    const approval = approvalFor(signTx([vote]))!;
    expect(approval).toBe('signTx:vote');
    expect(isWhitelisted(saved(approval), signTx([vote]), 'site.test', rpc)).toBe(true);
    expect(isWhitelisted(saved(approval), signTx([follow]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved(approval), signTx([vote, follow]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved(approval), broadcast([vote]), 'site.test', rpc)).toBe(false);
  });

  it.each([
    ['an unreadable transaction', signTx([unreadable])],
    ['an unreadable broadcast', broadcast([unreadable])],
    ['a share of a post rewards', signTx([rewards])],
    ['the active key', signTx([vote], 'Active')],
    ['the memo key', signTx([vote], 'Memo')],
    // NFTs move money and need the active key, which no approval covers, whatever the site calls it.
    ['an NFT bought with the active key', signTx([[
          'nft',
          {
            account: 'alice',
            action: [3, { author: 'bobby', permlink: 'p', edition: 0, price: '2.500 PXS', extensions: [] }],
            extensions: [],
          },
        ]], 'Active')],
    ['an NFT sent as if posting', signTx([[
          'nft',
          {
            account: 'alice',
            action: [3, { author: 'bobby', permlink: 'p', edition: 0, price: '2.500 PXS', extensions: [] }],
            extensions: [],
          },
        ]])],
  ])('never covers %s', (_, request) => {
    expect(approvalFor(request)).toBeNull();
  });

  it.each([
    [
      'a change to who controls the account',
      [
        'account_update2',
        {
          account: 'alice',
          active: { weight_threshold: 1, account_auths: [], key_auths: [[KEY_A, 1]] },
          json_metadata: '',
          posting_json_metadata: '',
          extensions: [],
        },
      ],
    ],
    [
      'even a harmless profile update, which reads the same',
      [
        'account_update2',
        {
          account: 'alice',
          json_metadata: '',
          posting_json_metadata: '{}',
          extensions: [],
        },
      ],
    ],
    [
      'a transfer',
      ['transfer', { from: 'alice', to: 'bob', amount: '1.000 PIXA', memo: '' }],
    ],
    [
      'a custom_json that needs the active key',
      [
        'custom_json',
        {
          id: 'follow',
          required_auths: ['alice'],
          required_posting_auths: [],
          json: JSON.stringify(['follow', { follower: 'alice', following: 'bob', what: ['blog'] }]),
        },
      ],
    ],
  ])('never covers %s, whichever key the site names', (_, operation) => {
    expect(approvalFor(signTx([operation]))).toBeNull();
    expect(approvalFor(broadcast([operation]))).toBeNull();
  });

  it('never covers acting as a different account', () => {
    const asTeam = [
      'vote',
      { voter: 'team.account', author: 'bob', permlink: 'p', weight: 100 },
    ];
    expect(approvalFor(signTx([asTeam]))).toBeNull();
    expect(approvalFor(broadcast([vote, asTeam]))).toBeNull();
    expect(
      isWhitelisted(saved('signTx:vote'), signTx([asTeam]), 'site.test', rpc),
    ).toBe(false);
  });

  it('ignores an approval saved for every transaction', () => {
    expect(isWhitelisted(saved('signTx'), signTx([vote]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved('broadcast'), broadcast([unreadable]), 'site.test', rpc)).toBe(false);
  });

  it.each(['decode', 'encode', 'encodeWithKeys', 'signBuffer'])(
    'keeps %s with the memo key out of an approval for the posting key',
    (type) => {
      const request = (method: string) =>
        ({ type, username: 'alice', method }) as never;
      expect(approvalFor(request('Posting'))).toBe(type);
      expect(approvalFor(request('Memo'))).toBeNull();
      expect(approvalFor(request('Active'))).toBeNull();
      expect(
        isWhitelisted(saved(type), request('Memo'), 'site.test', rpc),
      ).toBe(false);
    },
  );

  it('can save a Pixholm move, and that covers nothing but moves', () => {
    const move = [
      'custom_json',
      {
        id: 'pixtopia.game',
        required_auths: [],
        required_posting_auths: ['alice'],
        json: JSON.stringify({ v: 1, do: [['build', { kind: 'lantern', x: 4, y: 7 }]] }),
      },
    ];
    const approval = approvalFor(signTx([move]))!;
    expect(approval).toBe('signTx:custom_json/pixtopia.game');
    expect(isWhitelisted(saved(approval), signTx([move]), 'site.test', rpc)).toBe(true);
    expect(isWhitelisted(saved(approval), signTx([follow]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved(approval), signTx([move, vote]), 'site.test', rpc)).toBe(false);
    // The Renown rules' moves are covered by the same approval, once they read.
    const cast = ['custom_json', { ...(move[1] as object), json: JSON.stringify({ v: 1, do: [['fish', {}]] }) }];
    expect(approvalFor(signTx([cast]))).toBe('signTx:custom_json/pixtopia.game');
    expect(isWhitelisted(saved(approval), signTx([cast]), 'site.test', rpc)).toBe(true);
    const self = ['custom_json', { ...(move[1] as object), json: JSON.stringify({ v: 1, do: [['water', { account: 'alice' }]] }) }];
    expect(approvalFor(signTx([self]))).toBeNull();
    expect(isWhitelisted(saved(approval), signTx([self]), 'site.test', rpc)).toBe(false);
    const asBob = ['custom_json', { ...(move[1] as object), required_posting_auths: ['bob'] }];
    expect(approvalFor(signTx([asBob]))).toBeNull();
    // Season 2's missions on foot and the world map's harbours too: a squad sent, each part handed in, ships to a harbour.
    for (const action of [
      ['mission.start', { mission: 'meadow-camp', squad: [1, 2, 3, 4], roles: 'gsms' }],
      ['mission.hand', { phase: 0, ticks: 1000, orders: 'sM16121rM2118gG01', print: '33a2ef2dc8eaacbf' }],
      ['keep', { harbour: 5, raid: 1, kite: 7, airship: 3 }],
      ['crew.war', { crew: 'Sky Larks' }],
      ['crew.fleet', { glider: 15, cloudship: 5 }],
    ]) {
      const season = ['custom_json', { ...(move[1] as object), json: JSON.stringify({ v: 1, do: [action] }) }];
      expect(approvalFor(signTx([season]))).toBe('signTx:custom_json/pixtopia.game');
      expect(isWhitelisted(saved(approval), signTx([season]), 'site.test', rpc)).toBe(true);
    }
    const unreadOrders = ['custom_json', { ...(move[1] as object), json: JSON.stringify({ v: 1, do: [
      ['crew.peace', {}], ['mission.hand', { phase: 0, ticks: 1000, orders: '0W1sD' }],
    ] }) }];
    expect(approvalFor(signTx([unreadOrders]))).toBeNull();
    expect(isWhitelisted(saved(approval), signTx([unreadOrders]), 'site.test', rpc)).toBe(false);
  });

  it('can save a Pixfield match day, and that covers nothing but match days', () => {
    const matchDay = (json: string, by = 'alice') => [
      'custom_json',
      { id: 'pixtopia.field', required_auths: [], required_posting_auths: [by], json },
    ];
    const one = JSON.stringify({ v: 1, c: '0123456789ab', i: 4, a: [['g'], ['q', '6-cup-frostvik-rookhold']], h: 'a6e58ddc7a3de36b' });
    const part = (p: number) => JSON.stringify({ v: 1, c: '0123456789ab', i: 4 + p, a: [['g']], p, of: 2 });
    const approval = approvalFor(signTx([matchDay(one)]))!;
    expect(approval).toBe('signTx:custom_json/pixtopia.field');
    expect(approvalWords(approval)).toBe('approval_pixfield');
    expect(isWhitelisted(saved(approval), signTx([matchDay(one)]), 'site.test', rpc)).toBe(true);
    // A long one goes as several messages in one transaction, still nothing but match days.
    expect(approvalFor(signTx([matchDay(part(0)), matchDay(part(1))]))).toBe(approval);
    expect(isWhitelisted(saved(approval), signTx([matchDay(one), follow]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved(approval), signTx([matchDay(one), vote]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved('signTx:custom_json/pixtopia.game'), signTx([matchDay(one)]), 'site.test', rpc)).toBe(false);
    // What doesn't read is never covered, nor someone else's career.
    const unread = JSON.stringify({ v: 1, c: '0123456789ab', i: 4, a: [['o', { kind: 'sell-the-ground' }]] });
    expect(approvalFor(signTx([matchDay(unread)]))).toBeNull();
    expect(isWhitelisted(saved(approval), signTx([matchDay(unread)]), 'site.test', rpc)).toBe(false);
    expect(approvalFor(signTx([matchDay(one, 'bob')]))).toBeNull();
    const custom = { type: KeychainRequestTypes.custom, username: 'alice', method: 'Posting', id: 'pixtopia.field', json: one } as never;
    expect(approvalFor(custom)).toBe('custom:pixtopia.field');
    expect(approvalWords('custom:pixtopia.field')).toBe('approval_pixfield');
    expect(approvalFor({ ...(custom as object), json: unread } as never)).toBeNull();
  });

  it('can save a Pixfield league move, and that covers nothing but league moves', () => {
    const leagueMove = (json: string, by = 'alice') => [
      'custom_json',
      { id: 'pixtopia.league', required_auths: [], required_posting_auths: [by], json },
    ];
    const take = JSON.stringify({ v: 1, l: 7, k: 'take', club: 'lotus-lake' });
    const bid = JSON.stringify({ v: 1, l: 7, k: 'do', o: { kind: 'bid', player: 'carol', fee: 477000 } });
    const approval = approvalFor(signTx([leagueMove(take)]))!;
    expect(approval).toBe('signTx:custom_json/pixtopia.league');
    expect(approvalWords(approval)).toBe('approval_pixfield_league');
    expect(isWhitelisted(saved(approval), signTx([leagueMove(take)]), 'site.test', rpc)).toBe(true);
    // Any league move is the same kind of request.
    expect(approvalFor(signTx([leagueMove(bid)]))).toBe(approval);
    expect(isWhitelisted(saved(approval), signTx([leagueMove(bid)]), 'site.test', rpc)).toBe(true);
    expect(isWhitelisted(saved(approval), signTx([leagueMove(take), follow]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved(approval), signTx([leagueMove(take), vote]), 'site.test', rpc)).toBe(false);
    // League moves and match days are approved apart.
    expect(isWhitelisted(saved('signTx:custom_json/pixtopia.field'), signTx([leagueMove(take)]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved('signTx:custom_json/pixtopia.game'), signTx([leagueMove(take)]), 'site.test', rpc)).toBe(false);
    // What doesn't read is never covered, nor someone else's move.
    const unread = JSON.stringify({ v: 1, l: 7, k: 'buy', item: 'session', paid: 10000 });
    expect(approvalFor(signTx([leagueMove(unread)]))).toBeNull();
    expect(isWhitelisted(saved(approval), signTx([leagueMove(unread)]), 'site.test', rpc)).toBe(false);
    expect(approvalFor(signTx([leagueMove(take, 'bob')]))).toBeNull();
    const custom = { type: KeychainRequestTypes.custom, username: 'alice', method: 'Posting', id: 'pixtopia.league', json: take } as never;
    expect(approvalFor(custom)).toBe('custom:pixtopia.league');
    expect(approvalWords('custom:pixtopia.league')).toBe('approval_pixfield_league');
    expect(isWhitelisted(saved('custom:pixtopia.league'), custom, 'site.test', rpc)).toBe(true);
    expect(approvalFor({ ...(custom as object), json: unread } as never)).toBeNull();
    expect(isWhitelisted(saved('custom:pixtopia.league'), { ...(custom as object), json: unread } as never, 'site.test', rpc)).toBe(false);
    // Only ever with the posting key.
    expect(approvalFor({ ...(custom as object), method: 'Active' } as never)).toBeNull();
  });

  it.each([
    ['pixtopia.ace', 'approval_pixace', { v: 1, a: 'yard', s: 'sprout', o: '1'.repeat(25), k: '110000001111', d: 'rose.blush.cream.plain.gloss.gold.rose.petals' }, { s: 'mallow#10' }, { a: 'paid' }],
    ['pixtopia.kart', 'approval_pixkart', { v: 1, a: 'work', c: '', o: '000000', m: '00000000', d: ['rose', 'none', 'classic'] }, { c: 'zeph#7' }, { a: 'paid' }],
    ['pixtopia.draft', 'approval_pixdraft', { v: 1, a: 'run', id: 'k3v9q0z1x8ab', k: 'ladder', h: 'orlo', r: [7, 0, 12], g: 'e45d9559af9e3e1ae3d8618e3ff72de1' }, { k: 'day' }, { v: 2 }],
    ['pixtopia.fray', 'approval_pixfray', { v: 1, a: 'match', id: 'k3v9q0z1x8ab', k: 'ladder', h: 'pyra', r: [1, 415, 7, 3, 5, 2], g: 'e45d9559af9e3e1ae3d8618e3ff72de1' }, { k: 'friends' }, { a: 'run' }],
    ['pixtopia.fantasy', 'approval_pixfield_fantasy', { v: 1, l: 1, d: 3, p: ['bobby', 'carol', 'dave', 'erin', 'frank'], c: 0 }, { c: 2 }, { v: 2 }],
  ])('can save a %s move, and that covers nothing but its game', (id, words, body, other, broken) => {
    const move = (more = {}, by = 'alice') => [
      'custom_json',
      { id, required_auths: [], required_posting_auths: [by], json: JSON.stringify({ ...body, ...more }) },
    ];
    const approval = approvalFor(signTx([move()]))!;
    expect(approval).toBe(`signTx:custom_json/${id}`);
    expect(approvalWords(approval)).toBe(words);
    expect(isWhitelisted(saved(approval), signTx([move()]), 'site.test', rpc)).toBe(true);
    // Another of the same game's is the same kind of request, and so are a few of them signed together, as they're sent.
    expect(isWhitelisted(saved(approval), signTx([move(other)]), 'site.test', rpc)).toBe(true);
    expect(isWhitelisted(saved(approval), signTx([move(), move(other)]), 'site.test', rpc)).toBe(true);
    // Nothing else rides along, and no other game's approval covers it.
    expect(isWhitelisted(saved(approval), signTx([move(), follow]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved(approval), signTx([move(), vote]), 'site.test', rpc)).toBe(false);
    for (const game of ['game', 'league', 'field', 'ace', 'kart', 'fantasy', 'draft', 'fray'].filter((name) => `pixtopia.${name}` !== id))
      expect(isWhitelisted(saved(`signTx:custom_json/pixtopia.${game}`), signTx([move()]), 'site.test', rpc)).toBe(false);
    // Nor another site, what doesn't read, or someone else's.
    expect(isWhitelisted(saved(approval), signTx([move()]), 'other.test', rpc)).toBe(false);
    expect(approvalFor(signTx([move(broken)]))).toBeNull();
    expect(isWhitelisted(saved(approval), signTx([move(), move(broken)]), 'site.test', rpc)).toBe(false);
    expect(approvalFor(signTx([move({}, 'bob')]))).toBeNull();
  });

  it('keeps one custom_json apart from another', () => {
    const custom = (id: string, json = '{}') =>
      ({
        type: KeychainRequestTypes.custom,
        username: 'alice',
        method: 'Posting',
        id,
        json,
      }) as never;
    const followJson = JSON.stringify(['follow', { follower: 'alice', following: 'bob', what: ['blog'] }]);
    expect(approvalFor(custom('follow', followJson))).toBe('custom:follow');
    expect(isWhitelisted(saved('custom:follow'), custom('rc'), 'site.test', rpc)).toBe(false);
    // An ID the wallet reads is approved only when this one reads, since its words say what it does.
    expect(approvalFor(custom('rc', '[]'))).toBeNull();
    expect(approvalFor(custom('follow', '{"anything":1}'))).toBeNull();
    expect(isWhitelisted(saved('custom:rc'), custom('rc', '[]'), 'site.test', rpc)).toBe(false);
    expect(
      approvalFor(custom('follow', JSON.stringify(['follow', { follower: 'bob', following: 'carol', what: ['blog'] }]))),
    ).toBeNull();
    const id = 'pixtopia.place';
    const json = JSON.stringify({ posts: ['one'], place: null });
    const pin = ['custom_json', { id, json, required_auths: [], required_posting_auths: ['alice'] }];
    expect(approvalFor(custom(id, json))).toBe('custom:pixtopia.place');
    expect(approvalFor(signTx([pin]))).toBe('signTx:custom_json/pixtopia.place');
    expect(approvalFor(broadcast([pin]))).toBe('broadcast:custom_json/pixtopia.place');
    expect(isWhitelisted(saved('custom:pixtopia.place'), custom(id, '{}'), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved('custom:pixtopia.game'), custom(id, json), 'site.test', rpc)).toBe(false);
    expect(approvalWords('custom:pixtopia.place')).toBe('approval_world_map');
    expect(approvalWords('signTx:custom_json/pixtopia.place')).toBe('approval_world_map');
    // Other apps' IDs are approved by ID, as before.
    expect(approvalFor(custom('another-app', '{"anything":1}'))).toBe('custom:another-app');
  });

  // As Pixtopia sends a reply: `withPixtopiaShare` in its `post-builder.ts`.
  const reply = (permlink = 're-p', shares = [{ account: 'pixtopia', weight: 500 }], options = {}) => [
    [
      'comment',
      {
        parent_author: 'bob',
        parent_permlink: 'p',
        author: 'alice',
        permlink,
        title: '',
        body: 'Nice',
        json_metadata: '{"app":"pixtopia/1"}',
      },
    ],
    [
      'comment_options',
      {
        author: 'alice',
        permlink,
        max_accepted_payout: '1000000.000 PXS',
        percent_pxs: 10000,
        allow_votes: true,
        allow_curation_rewards: true,
        extensions: [[0, { beneficiaries: shares }]],
        ...options,
      },
    ],
  ];

  it('can save replies that share exactly as approved, and nothing else', () => {
    const approval = approvalFor(signTx(reply()))!;
    expect(approval).toBe('signTx:comment+comment_options/pixtopia=500');
    expect(isWhitelisted(saved(approval), signTx(reply('another-reply')), 'site.test', rpc)).toBe(true);
    // Any other share is another approval.
    expect(
      isWhitelisted(saved(approval), signTx(reply('re-p', [{ account: 'mallory', weight: 500 }])), 'site.test', rpc),
    ).toBe(false);
    expect(
      isWhitelisted(saved(approval), signTx(reply('re-p', [{ account: 'pixtopia', weight: 5000 }])), 'site.test', rpc),
    ).toBe(false);
    expect(
      isWhitelisted(
        saved(approval),
        signTx(reply('re-p', [{ account: 'mallory', weight: 500 }, { account: 'pixtopia', weight: 500 }])),
        'site.test',
        rpc,
      ),
    ).toBe(false);
    // Nor does it cover a post without the share, or a share alone.
    expect(isWhitelisted(saved(approval), signTx([reply()[0]]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved(approval), signTx([reply()[1]]), 'site.test', rpc)).toBe(false);
  });

  it.each([
    ['declined rewards', { max_accepted_payout: '0.000 PXS' }],
    ['a lower limit', { max_accepted_payout: '10.000 PXS' }],
    ['all Pixa Power', { percent_pxs: 0 }],
    ['likes turned off', { allow_votes: false }],
    ['curation turned off', { allow_curation_rewards: false }],
    ['another author', { author: 'bob' }],
    ['a post already out', { permlink: 'an-older-post' }],
    ['a field nobody sends', { extra: 1 }],
    ['two extensions', { extensions: [[0, { beneficiaries: [{ account: 'pixtopia', weight: 500 }] }], [0, { beneficiaries: [] }]] }],
    ['a share with more in it', { extensions: [[0, { beneficiaries: [{ account: 'pixtopia', weight: 500, more: 1 }] }]] }],
    ['no shares', { extensions: [] }],
  ])('never covers reward settings with %s', (_, options) => {
    expect(approvalFor(signTx(reply('re-p', undefined, options)))).toBeNull();
    expect(approvalFor(broadcast(reply('re-p', undefined, options)))).toBeNull();
  });

  it('never covers reward settings alone, on a post that is already out', () => {
    expect(approvalFor(signTx([reply()[1]]))).toBeNull();
    expect(approvalFor(signTx([vote, reply()[1]]))).toBeNull();
  });

  it('keeps likes, downvotes and taking a vote back apart', () => {
    const weighted = (weight: number) => ['vote', { voter: 'alice', author: 'bob', permlink: 'p', weight }];
    expect(approvalFor(signTx([weighted(100)]))).toBe('signTx:vote');
    expect(approvalFor(signTx([weighted(-10000)]))).toBe('signTx:vote/down');
    expect(approvalFor(signTx([weighted(0)]))).toBe('signTx:vote/remove');
    expect(isWhitelisted(saved('signTx:vote'), signTx([weighted(-10000)]), 'site.test', rpc)).toBe(false);
    expect(isWhitelisted(saved('signTx:vote'), signTx([weighted(0)]), 'site.test', rpc)).toBe(false);
    const request = (weight: unknown) =>
      ({ type: KeychainRequestTypes.vote, username: 'alice', method: 'Posting', author: 'bob', permlink: 'p', weight }) as never;
    expect(approvalFor(request(10000))).toBe('vote');
    expect(approvalFor(request('10000'))).toBe('vote');
    expect(approvalFor(request(-1))).toBe('vote/down');
    expect(approvalFor(request(0))).toBe('vote/remove');
    expect(approvalFor(request('1.5'))).toBeNull();
    expect(isWhitelisted(saved('vote'), request(-10000), 'site.test', rpc)).toBe(false);
  });

  it('pairs reward settings one to one with the posts they are for', () => {
    const [post, options] = reply();
    const edit = ['comment', { ...(post[1] as object), permlink: 'an-older-post', body: 'Changed' }];
    expect(approvalFor(signTx([edit, post, options]))).toBeNull();
    expect(approvalFor(signTx([post, options, edit]))).toBeNull();
    expect(approvalFor(signTx([options, post]))).toBe('signTx:comment+comment_options/pixtopia=500');
    expect(approvalFor(signTx([post, options, options]))).toBeNull();
    expect(approvalFor(signTx([post, post, options]))).toBeNull();
    const [second, secondOptions] = reply('re-p-2');
    expect(approvalFor(signTx([post, options, second, secondOptions]))).toBe(
      'signTx:comment+comment_options/pixtopia=500',
    );
    expect(approvalFor(signTx([post, secondOptions, second, options]))).toBe(
      'signTx:comment+comment_options/pixtopia=500',
    );
    // Two different splits in one transaction have no words of their own, so they ask.
    const [third, thirdOptions] = reply('re-p-3', [{ account: 'carol', weight: 500 }]);
    expect(approvalFor(signTx([post, options, third, thirdOptions]))).toBeNull();
  });

  it('says what an approval covers, in the dialog and the settings', () => {
    expect(approvalWords('signTx:vote/down')).toBe('approval_downvotes');
    expect(approvalWords('vote/remove')).toBe('approval_unvotes');
    // An ID can hold a colon, and only the whole ID has words.
    expect(approvalWords('custom:follow:other')).toBeNull();
    expect(approvalWords('custom:pixtopia.game:other')).toBeNull();
    expect(approvalLabel('custom:follow:other')).toBe('popup_custom: follow:other');
    // A saved approval can come from an imported file.
    expect(approvalWords('constructor')).toBeNull();
    expect(approvalWords('signTx:constructor')).toBeNull();
    expect(approvalWords('custom:__proto__')).toBeNull();
    expect(() => approvalLabel('constructor')).not.toThrow();
    expect(approvalWords('signTx:vote')).toBe('approval_likes');
    expect(approvalWords('vote')).toBe('approval_likes');
    expect(approvalWords('custom:pixtopia.game')).toBe('approval_pixholm');
    expect(approvalWords('signTx:custom_json/pixtopia.game')).toBe('approval_pixholm');
    expect(approvalWords('signTx:comment+comment_options/pixtopia=500')).toBe(
      'approval_posts_sharing approval_share 5% @pixtopia',
    );
    expect(approvalWords('signTx:comment+vote')).toBe('approval_posts and approval_likes');
    // A share without its post, or a kind with no words, keeps the request's name.
    expect(approvalWords('signTx:comment_options/pixtopia=500')).toBeNull();
    expect(approvalWords('signTx:custom_json/other')).toBeNull();
    expect(approvalWords('custom:other')).toBeNull();
    expect(approvalWords('transfer')).toBeNull();
    expect(approvalLabel('signTx:comment+vote')).toBe('Approval_posts and approval_likes');
    expect(approvalLabel('signTx:custom_json/other')).toBe('popup_sign_tx: custom json/other');
    expect(approvalLabel('transfer')).toBe('popup_transfer');
  });
});

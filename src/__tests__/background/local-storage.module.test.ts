import MkModule from '@background/mk.module';
import LocalStorageModule from '@background/local-storage.module';
import BgdAccountsUtils from '@background/utils/accounts.utils';
import { Rpc } from '@interfaces/rpc.interface';
import { LocalStorageKeyEnum } from '@reference-data/local-storage-key.enum';
import mocksImplementation from 'src/__tests__/utils-for-testing/implementations/implementations';
import { CustomDataFromLocalStorage } from 'src/__tests__/utils-for-testing/interfaces/mocks.interface';
import mk from 'src/__tests__/utils-for-testing/data/mk';
import LocalStorageUtils from 'src/utils/localStorage.utils';

describe('local-storage.module tests:\n', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.resetModules();
    jest.restoreAllMocks();
    jest.resetAllMocks();
  });

  it('migrates preferences without rewriting an old Hive RPC', async () => {
    jest.spyOn(MkModule, 'getMk').mockResolvedValue(mk.user.one);
    jest
      .spyOn(BgdAccountsUtils, 'getAccountsFromLocalStorage')
      .mockResolvedValue([]);
    LocalStorageUtils.getValueFromLocalStorage = jest
      .fn()
      .mockImplementation((...args: any[]) =>
        mocksImplementation.getValuefromLS(args[0], {
          customStorageVersion: 2,
          customCurrentRpc: {
            uri: 'https://hived.privex.io/',
          } as Rpc,
        } as CustomDataFromLocalStorage),
      );
    const sSaveValueInLocalStorage = jest.spyOn(
      LocalStorageUtils,
      'saveValueInLocalStorage',
    );
    await LocalStorageModule.checkAndUpdateLocalStorage();
    expect(sSaveValueInLocalStorage).not.toHaveBeenCalledWith(
      LocalStorageKeyEnum.CURRENT_RPC,
      expect.anything(),
    );
    expect(sSaveValueInLocalStorage).toHaveBeenNthCalledWith(
      1,
      LocalStorageKeyEnum.LOCAL_STORAGE_VERSION,
      3,
    );
    expect(sSaveValueInLocalStorage).toHaveBeenNthCalledWith(
      2,
      LocalStorageKeyEnum.FAVORITE_USERS,
      {
        'keychain.tests': [
          { value: 'one1', subLabel: '' },
          { value: 'two2', subLabel: '' },
          { value: 'three3', subLabel: '' },
        ],
      },
    );
    expect(sSaveValueInLocalStorage).toHaveBeenNthCalledWith(
      3,
      LocalStorageKeyEnum.LOCAL_STORAGE_VERSION,
      4,
    );
  });

  it.each([
    [undefined, true],
    [{ uri: 'https://api.pixagram.com', testnet: false }, true],
    [{ uri: 'https://api.pixtopia.net', testnet: false }, true],
    [{ uri: 'https://my.own.node', testnet: false }, false],
  ])(
    'turns automatic switching on, except with a node of one’s own: %p',
    async (customCurrentRpc, turnedOn) => {
      jest
        .spyOn(LocalStorageUtils, 'getValueFromLocalStorage')
        .mockImplementation((...args: any[]) =>
          mocksImplementation.getValuefromLS(args[0], {
            customStorageVersion: 5,
            customSwitchAuto: false,
            customCurrentRpc,
          } as CustomDataFromLocalStorage),
        );
      const save = jest
        .spyOn(LocalStorageUtils, 'saveValueInLocalStorage')
        .mockResolvedValue(undefined);
      await LocalStorageModule.checkAndUpdateLocalStorage();
      expect(save.mock.calls).toEqual([
        ...(turnedOn ? [[LocalStorageKeyEnum.SWITCH_RPC_AUTO, true]] : []),
        [LocalStorageKeyEnum.LOCAL_STORAGE_VERSION, 6],
      ]);
    },
  );

  it('leaves the setting alone once it’s the person’s', async () => {
    jest
      .spyOn(LocalStorageUtils, 'getValueFromLocalStorage')
      .mockImplementation((...args: any[]) =>
        mocksImplementation.getValuefromLS(args[0], {
          customStorageVersion: 6,
          customSwitchAuto: false,
        } as CustomDataFromLocalStorage),
      );
    const save = jest.spyOn(LocalStorageUtils, 'saveValueInLocalStorage');
    await LocalStorageModule.checkAndUpdateLocalStorage();
    expect(save).not.toHaveBeenCalled();
  });
});

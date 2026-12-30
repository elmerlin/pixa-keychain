import { HiveTxUtils } from 'src/popup/hive/utils/hive-tx.utils';
import HiveUtils from 'src/popup/hive/utils/hive.utils';

// From Pixa's hardfork 32 an account has conversion power worth 10% of the Pixa Power it can use, in any seven days. PXS
// turned into PIXA uses twice what the PXS are worth; PIXA turned into PXS uses what the new PXS are worth. Pixa refuses
// a conversion that needs more. Before it there is no limit, but a PXS conversion still waiting as it starts isn't paid:
// its PXS come back. Read from the node's code (`convert_evaluator`, database_conversion_power.cpp).

/** The earliest the hardfork can start. The witnesses decide whether it does. */
const HARDFORK_32 = new Date('2026-12-31T12:00:00Z');
const THOUSANDTHS = 1000;

export interface ConversionPower {
  /** The most PXS that can be converted now. */
  pxs: number;
  /** The most PIXA that can be put up for PXS now. */
  pixa: number;
}

const amount = (value?: { amount: string; precision: number }) => {
  if (value?.precision !== 3 || !/^\d+$/.test(value.amount))
    throw new Error('Unexpected conversion power');
  return Number(value.amount);
};

/** What the account can convert now, or null while Pixa doesn't limit it. */
const get = async (username: string): Promise<ConversionPower | null> => {
  if ((await HiveUtils.getHardforkVersion()) < 32) return null;
  const [accounts, price] = await Promise.all([
    HiveTxUtils.getData(
      'database_api.find_accounts',
      { accounts: [username] },
      'accounts',
    ),
    HiveUtils.getCurrentMedianHistoryPrice(),
  ]);
  const account = accounts[0];
  const left = Math.max(
    0,
    amount(account.conversion_power_limit) -
      amount(account.conversion_power_used),
  );
  const pixaPerPxs =
    parseFloat(price.quote.toString()) / parseFloat(price.base.toString());
  // Rounded down a hair early, so what it says is never refused: the node counts whole thousandths.
  const down = (value: number) => Math.floor(value * (1 - 1e-12)) / THOUSANDTHS;
  return {
    pxs: down(left / 2 / pixaPerPxs),
    // Half of it is converted, less a fee of 5%, and that is what's measured.
    pixa: down(left * 2.1),
  };
};

export const ConversionPowerUtils = { get, HARDFORK_32 };

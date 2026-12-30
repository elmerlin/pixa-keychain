import { ConversionPowerUtils } from '@hiveapp/utils/conversion-power.utils';
import { ErrorUtils } from '@hiveapp/utils/error.utils';
import { HiveTxUtils } from '@hiveapp/utils/hive-tx.utils';

// @pixtopia's own figures and Pixa's price on 30 December 2026, with the hardfork stood in for.
const pixa = (amount: string) => ({
  amount,
  precision: 3,
  nai: '@@000000021',
});
const chain = (hardfork: string, used = '0') => {
  const asked: string[] = [];
  HiveTxUtils.getData = jest.fn(
    async (method: string, _params: any, key?: string) => {
      asked.push(method);
      const answers: Record<string, any> = {
        'condenser_api.get_hardfork_version': hardfork,
        'condenser_api.get_current_median_history_price': {
          base: '2122465.660 PXS',
          quote: '3477142559.700 PIXA',
        },
        'database_api.find_accounts': {
          accounts: [
            {
              name: 'pixtopia',
              conversion_power_limit: pixa('79949000'),
              conversion_power_used: pixa(used),
            },
          ],
        },
      };
      return key ? answers[method][key] : answers[method];
    },
  );
  return asked;
};

describe('conversion-power.utils tests:\n', () => {
  it('Limits nothing before hardfork 32, and asks for nothing more', async () => {
    const asked = chain('1.31.0');
    expect(await ConversionPowerUtils.get('pixtopia')).toBeNull();
    expect(asked).toEqual(['condenser_api.get_hardfork_version']);
  });

  it('Says what Pixa still accepts from hardfork 32', async () => {
    chain('1.32.0');
    expect((await ConversionPowerUtils.get('pixtopia'))!.pxs).toBe(24.4);
    expect((await ConversionPowerUtils.get('pixtopia'))!.pixa).toBeCloseTo(
      167892.9,
      2,
    );
    chain('1.32.0', '60000000');
    expect((await ConversionPowerUtils.get('pixtopia'))!.pxs).toBe(6.088);
    chain('1.32.0', '99999999');
    expect(await ConversionPowerUtils.get('pixtopia')).toEqual({
      pxs: 0,
      pixa: 0,
    });
  });

  it('Says a refusal over the limit in words', () => {
    const error = ErrorUtils.parse({
      data: {
        stack: [
          {
            context: { method: 'use_conversion_power' },
            format: "Account ${subject} can't convert that much in seven days",
          },
        ],
      },
    });
    expect(error.message).toBe('convert_weekly_limit_error');
  });
});

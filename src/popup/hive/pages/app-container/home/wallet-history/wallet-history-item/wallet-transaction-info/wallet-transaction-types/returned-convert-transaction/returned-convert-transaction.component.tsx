import { ReturnedConvert } from '@interfaces/transaction.interface';
import React from 'react';
import { GenericTransactionComponent } from 'src/popup/hive/pages/app-container/home/wallet-history/wallet-history-item/wallet-transaction-info/wallet-transaction-types/generic-transaction/generic-transaction.component';

interface Props {
  transaction: ReturnedConvert;
}

export const ReturnedConvertTransactionComponent = ({ transaction }: Props) => (
  <GenericTransactionComponent
    transaction={transaction}
    detail={chrome.i18n.getMessage(
      'popup_html_wallet_info_convert_request_returned',
      [transaction.amount],
    )}
  />
);

// Имена номинаций прогнозов из auction_result / results|<auction_id> — формат
// хранения Auction (ResultsJournal.nominationNames), а не человеческие подписи.
// В снимке личные угаданные номинации называются по-русски (спецификация 7.3).

export const NOMINATION_LABELS: Readonly<Record<string, string>> = {
  most_expensive_lot: "Самый дорогой лот",
  total_sales: "Общая сумма",
  most_bids_lot: "Лот с наибольшим числом ставок",
  biggest_growth_lot: "Лот с наибольшим ростом цены",
  most_bidders_lot: "Лот с наибольшим числом участников",
  total_bids: "Всего ставок",
  final_most_expensive_lot: "Самый дорогой лот финала",
  final_total_sales: "Общая сумма финала",
  final_biggest_growth_lot: "Рост цены в финале",
  final_total_bids: "Всего ставок в финале",
};

export const NOMINATION_ORDER: readonly string[] = [
  "most_expensive_lot",
  "total_sales",
  "most_bids_lot",
  "biggest_growth_lot",
  "most_bidders_lot",
  "total_bids",
  "final_most_expensive_lot",
  "final_total_sales",
  "final_biggest_growth_lot",
  "final_total_bids",
];

export function nominationLabel(nomination: string): string {
  return NOMINATION_LABELS[nomination] ?? nomination;
}

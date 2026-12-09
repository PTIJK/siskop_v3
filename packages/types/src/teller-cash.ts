export interface TellerCashSession {
  id: string;
  unitId: string;
  openedAt: string;
  closedAt: string | null;
  openingAmount: string;
  expectedAmount: string;
  countedAmount: string | null;
  variance: string | null;
}

export interface TellerCashOverview {
  active: TellerCashSession | null;
  history: TellerCashSession[];
}

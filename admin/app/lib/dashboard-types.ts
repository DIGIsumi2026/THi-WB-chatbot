export type DashboardRange = '7d' | '30d' | 'month';

export type DashboardStats = {
  range: DashboardRange;
  today: number;
  total: number;
  pending: number;
  uniqueCustomers: number;
  averageHumanSeconds: number | null;
  slaPercent: number | null;

  daily: Array<{
    date: string;
    label: string;
    count: number;
  }>;

  status: {
    bot: number;
    human: number;
    pending: number;
    resolved: number;
  };

  pendingItems: Array<{
    id: string;
    name: string;
    phone: string |null;
    product: string;
    pendingMessage: string | null;
    startedAt: string;
    status: string;
  }>;

  refreshedAt: string;
};

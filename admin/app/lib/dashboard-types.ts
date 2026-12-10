
export type DashboardStats = {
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

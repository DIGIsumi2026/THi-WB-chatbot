export type DashboardRange = '7d' | '30d' | 'month';

export const PENDING_PREVIEW_LIMIT = 7;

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
  pendingOverflow: {
    count: number;
    newest: { name: string; pendingMessage: string | null } | null;
  } | null;

  refreshedAt: string;
};

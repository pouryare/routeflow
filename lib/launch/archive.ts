export const ARCHIVE_TABLES = [
  "customers", "contacts", "products", "orders", "payments", "journals", "ledger_entries",
  "stock_movements", "stock_reservations", "deliveries", "delivery_runs", "purchases",
  "batches", "cheques", "commission_payments", "driver_commission_payments",
  "manager_commission_payments", "sales", "credit_approvals", "order_discounts",
  "purchase_orders", "cash_refunds", "deposit_slips", "expense_claims", "staff_loan_entries",
  "samples", "profit_splits", "delivery_line_batches", "order_events", "order_events_archive",
  "activities", "customer_holds", "customer_loans", "cash_handovers", "discount_commission_shares",
  "order_transfers", "delivery_ratings", "entry_places", "expense_receipts", "historical_returns",
  "historical_sale_batch_approvals", "payment_promises", "profit_split_groups", "profit_split_lines",
  "quality_complaints", "reconciliations", "staff_advance_requests", "tasks",
] as const;

export const ARCHIVE_CHILDREN = {
  order_lines: { parent: "orders", foreignKey: "order_id" },
  payment_allocations: { parent: "payments", foreignKey: "payment_id" },
  delivery_stops: { parent: "delivery_runs", foreignKey: "run_id" },
  delivery_lines: { parent: "deliveries", foreignKey: "delivery_id" },
  purchase_lines: { parent: "purchases", foreignKey: "purchase_id" },
  purchase_order_lines: { parent: "purchase_orders", foreignKey: "purchase_order_id" },
  packagings: { parent: "products", foreignKey: "product_id" },
  product_prices: { parent: "products", foreignKey: "product_id" },
  lead_run_stops: { parent: "delivery_runs", foreignKey: "run_id" },
} as const;

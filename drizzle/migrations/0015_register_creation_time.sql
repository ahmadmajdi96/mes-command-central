-- Old stock balances have a last update but no reliable original insert time.
ALTER TABLE public.inventory_levels ADD COLUMN created_at timestamptz;
ALTER TABLE public.inventory_levels ALTER COLUMN created_at SET DEFAULT now();
-- Preserve the installed view definition, including later fulfillment fields.
CREATE VIEW public.oms_line_fulfillment_register WITH (security_invoker=true) AS
SELECT progress.*,line.created_at FROM public.v_line_fulfillment progress
JOIN public.sales_order_lines line ON line.id=progress.order_line_id;
CREATE VIEW public.oms_supply_demand_register WITH (security_invoker=true) AS
SELECT balance.*,product.created_at FROM public.v_supply_demand balance JOIN public.products product ON product.id=balance.product_id;
GRANT SELECT ON public.oms_line_fulfillment_register,public.oms_supply_demand_register TO authenticated,service_role;

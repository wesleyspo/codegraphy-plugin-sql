CREATE OR REPLACE FUNCTION public.broken_sync()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE public.catalog_item SET synced = true;
-- missing END and closing dollar quote

CREATE OR REPLACE FUNCTION public.recovered_sync()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.item_audit (item_id)
  SELECT item_id FROM public.catalog_item;
END;
$$;

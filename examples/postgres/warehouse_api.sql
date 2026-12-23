CREATE OR REPLACE FUNCTION public.location_desc(p_id integer)
RETURNS text
LANGUAGE sql
AS $$
  SELECT loc_name FROM public.warehouse_location WHERE loc_id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.location_desc(p_code text)
RETURNS text
LANGUAGE sql
AS $$
  SELECT loc_name FROM public.warehouse_location WHERE loc_code = p_code;
$$;

CREATE OR REPLACE FUNCTION public.sync_item(p_id integer)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  c refcursor;
BEGIN
  OPEN c FOR EXECUTE 'SELECT item_id FROM public.catalog_item WHERE item_id = $1' USING p_id;
  UPDATE public.catalog_item
     SET synced = true
   WHERE item_id = p_id;
  PERFORM public.touch_item(p_id);
END;
$$;

CREATE OR REPLACE VIEW public.active_items AS
  SELECT item_id, loc_id
    FROM public.catalog_item
   WHERE loc_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.catalog_item_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.item_audit (item_id) VALUES (NEW.item_id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_item_audit
AFTER INSERT ON public.catalog_item
FOR EACH ROW
EXECUTE FUNCTION public.catalog_item_audit();

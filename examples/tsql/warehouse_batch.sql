CREATE TABLE dbo.catalog_item (
  item_id int NOT NULL,
  loc_id int NOT NULL
);
GO

CREATE OR ALTER PROCEDURE dbo.usp_sync_items
AS
BEGIN
  SET NOCOUNT ON;

  WITH ranked_items AS (
    SELECT i.item_id, l.loc_name
      FROM dbo.catalog_item i
      JOIN dbo.warehouse_location l ON l.loc_id = i.loc_id
  )
  MERGE INTO dbo.item_stage AS tgt
  USING ranked_items AS src
    ON tgt.item_id = src.item_id
  WHEN MATCHED THEN UPDATE SET loc_name = src.loc_name
  WHEN NOT MATCHED THEN INSERT (item_id, loc_name) VALUES (src.item_id, src.loc_name);

  EXEC dbo.usp_finalize_items;
END
GO

CREATE VIEW dbo.active_items
AS
  SELECT item_id, loc_id
    FROM dbo.catalog_item
   WHERE loc_id IS NOT NULL;
GO

CREATE OR ALTER PROCEDURE dbo.usp_dynamic_sync
AS
BEGIN
  EXEC sp_executesql @stmt;
END
GO

CREATE TABLE dbo.broken_stage (
  item_id int NOT NULL,
  loc_id int
GO

CREATE OR ALTER PROCEDURE dbo.usp_recovered
AS
BEGIN
  SELECT item_id FROM dbo.catalog_item;
  EXEC dbo.usp_finalize_items;
END
GO

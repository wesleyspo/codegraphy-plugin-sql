CREATE MATERIALIZED VIEW item_sales_mv
AS
SELECT o.order_id,
       ROUND(pricing_pkg.unit_price(o.item_id) / CASE WHEN o.qty = 0 THEN 1 ELSE o.qty END) AS unit_amt,
       c.customer_name
  FROM sales_order o
  JOIN customer c ON c.customer_id = o.customer_id
 WHERE o.status = 'OPEN'
   AND o.amount > 0
USING ENFORCED CONSTRAINTS;
/

CREATE TABLE sales_snapshot (
  order_id NUMBER,
  CONSTRAINT fk_sales_order FOREIGN KEY (order_id) REFERENCES sales_order(order_id)
);
/

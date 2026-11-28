-- movedAt/createdAt são TIMESTAMP sem fuso, gravados em UTC.
-- A data da venda passa a ser o dia civil em Manaus (America/Manaus, UTC−4).
WITH sold AS (
  SELECT o.id,
         COALESCE(
           (
             SELECT MIN(m."movedAt")
             FROM "StockMovement" m
             WHERE m.reference = 'venda:' || o.id
           ),
           (
             SELECT MIN(c."createdAt")
             FROM "CashMovement" c
             WHERE c."sessionId" = o."cashSessionId"
               AND (
                 c.reason = 'Venda ' || o."controlNumber"::text
                 OR c.reason LIKE 'Venda ' || o."controlNumber"::text || ' (%'
               )
           )
         ) AS sold_at
  FROM "SalesOrder" o
  WHERE o.status IN ('CONFIRMED', 'CANCELLED')
)
UPDATE "SalesOrder" o
SET "orderDate" = ((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Manaus')::date
FROM sold s
WHERE o.id = s.id
  AND s.sold_at IS NOT NULL
  AND o."orderDate" IS DISTINCT FROM ((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Manaus')::date;

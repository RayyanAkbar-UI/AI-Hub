# ADR-003 — Monetary units

Date: 2026-12-23
Status: accepted by Rayyan at G0 on 2026-12-23, including the limits documented here
Owner: Coordinator

## Decision

- Real money is an integer count of micro-rupiah. Rp1 = 1,000,000 units.
- Every monetary field name ends in `MicroIdr`. The kit's draft names `maxCostIdr`, `worstCaseCostIdr` and `normalizedCostIdr` are replaced by `Charge` objects that contain `amountMicroIdr`.
- One credit stands for Rp10 of planned spend, or 10,000,000 units. Converting money to credits rounds up.
- Values are JavaScript safe integers, validated at every boundary. Multiplication and division use BigInt internally. A result that is negative or too large throws.
- The largest amount is 9,007,199,254,740,991 units, about Rp9.007 billion. PostgreSQL will store `BIGINT`.
- Simulated credits are a separate branded type. No function converts them to money, and a `Charge` is either `simulated` or `real`. Mock tasks accept only the first, and local and live tasks only the second. All charges inside one estimate, and inside one usage report, must be the same kind.

## Why not whole rupiah

One model token can cost well under Rp1. Rounding each call up to a whole rupiah would overstate cost, and rounding down would hide it.

## Limits

Totals above Rp9 billion would need a wider type and a new contract version. Exchange rates, taxes and fees are not modeled yet.

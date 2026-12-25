<!-- Generated from backend .agents/shared/rules/45-money-imports.md; do not edit this copy. -->
# Money, tax, imports and payments

- Monetary input uses the existing decimal-string contract and Decimal calculations. Apply explicit statutory rounding, not binary floating-point totals.
- Check the correct FY/AY, selected regime, rules/schema version and official references for tax changes. Show unsupported or provisional computations honestly.
- Preserve source data when conditional sections or regimes change. Do not double-count imported income or withholding. Missing hash metadata must be traced, not replaced by fabricated values.
- API provider purchase/integration is pending. PAN/DOB entry is manual preparation unless a real authorized provider contract has been implemented and verified. No fabricated OTP, government prefill or filing acknowledgement.
- Payment tests use synthetic events with verified signatures and idempotency. Do not initiate real charges or refunds without explicit instructions.
- A successful build/test suite does not certify statutory completeness. Add meaningful boundary/reference fixtures for affected calculations and report remaining limits.

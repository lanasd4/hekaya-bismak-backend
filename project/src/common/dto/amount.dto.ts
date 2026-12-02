import { IsNumber, IsPositive, Max } from 'class-validator';

/** A money amount: positive, at most 2 decimal places (so no float rounding surprises). */
export class AmountDto {
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @IsPositive()
  @Max(1_000_000)
  amount: number;
}

import { IsInt, Min, ValidateIf } from 'class-validator';

export class RmAssignAccountantDto {
  @IsInt()
  @Min(1)
  user_id!: number;

  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  accountant_id!: number | null;
}

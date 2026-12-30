import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CloseDeliveryChallanDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  closureNotes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}

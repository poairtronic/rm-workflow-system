import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Vendor } from '../../vendor/entities/vendor.entity.js';

export interface IntegrationVendorRecord {
  id: string;
  code: string;
  name: string;
  active: boolean;
}

export interface IntegrationVendorListResponse {
  contractVersion: '1.0';
  serverTime: string;
  fullSnapshot: true;
  hasMore: false;
  nextCursor: null;
  tombstones: [];
  items: IntegrationVendorRecord[];
}

@Injectable()
export class IntegrationVendorService {
  constructor(
    @InjectRepository(Vendor)
    private readonly vendorRepo: Repository<Vendor>,
  ) {}

  async listVendors(): Promise<IntegrationVendorListResponse> {
    const vendors = await this.vendorRepo.find({
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
      },
      order: {
        code: 'ASC',
        id: 'ASC',
      },
    });

    return {
      contractVersion: '1.0',
      serverTime: new Date().toISOString(),
      fullSnapshot: true,
      hasMore: false,
      nextCursor: null,
      tombstones: [],
      items: vendors.map((vendor) => ({
        id: vendor.id,
        code: vendor.code,
        name: vendor.name,
        active: Boolean(vendor.isActive),
      })),
    };
  }
}

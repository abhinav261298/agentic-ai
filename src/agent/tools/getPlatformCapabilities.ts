// src/agent/tools/getPlatformCapabilities.ts
//
// Tool B: getPlatformCapabilities
//
// PURPOSE:
//   Return structured, verifiable information about the MakerVerse platform.
//   All facts here are sourced directly from data/makerverse.txt — nothing
//   invented or extrapolated.
//
// DESIGN:
//   - Data lives in a typed constant (PLATFORM_CAPABILITIES) in this file.
//   - The function is synchronous and cannot call Gemini, the DB, or any
//     external service. Pure data access.
//   - Callers (the agent loop) can pass a category filter to limit the response
//     to the section most relevant to the user's question.

// ─── Platform capability data ─────────────────────────────────────────────────
// Source of truth: data/makerverse.txt
// Keep in sync with the ingested document; never add facts not in that file.

export const PLATFORM_CAPABILITIES = {
  overview: {
    name: 'MakerVerse',
    description:
      'A manufacturing quotation platform that allows customers to request ' +
      'manufacturing quotes by uploading 3D CAD files.',
    architecture:
      'Backend-heavy enterprise application with APIs consumed by web-based ' +
      'frontend applications. Backend services implemented in Node.js and TypeScript.',
    database: 'PostgreSQL (primary relational database)',
  },

  manufacturingTechnologies: {
    supported: ['CNC machining', 'FDM', 'SLS', 'SLA'],
    description:
      'When a customer uploads a CAD file, the system processes manufacturing ' +
      'technology, material, finishing requirements, and part characteristics to ' +
      'support quotation generation.',
  },

  cadFileFormats: {
    supported: ['STEP', 'STP', 'STL'],
    description:
      'Customers can upload STEP, STP, and STL files for manufacturing requirements.',
  },

  authAndAuthorization: {
    mechanisms: ['Authentication', 'Authorization', 'Role-Based Access Control (RBAC)'],
    description:
      'Different users can have different roles and permissions. RBAC is used to ' +
      'restrict access to protected operations.',
    supplierOnboarding:
      'Suppliers can be invited through an email invitation process. The invitation ' +
      'contains a secure token that allows the invited supplier to complete registration.',
  },

  supplierWorkflows: {
    description:
      'Customers create a quotation request and submit it to suppliers. ' +
      'Suppliers can review requests and provide pricing and delivery information.',
    multiTenancy:
      'The platform supports multiple suppliers. Supplier data and operations are ' +
      'isolated from other suppliers using tenant-level data isolation.',
    businessStates:
      'A quotation can go through multiple business states before it becomes an order. ' +
      'The system maintains data consistency when multiple requests are processed concurrently.',
  },

  backgroundProcessing: {
    description:
      'Background processing is used for sending supplier notifications, processing ' +
      'scheduled activities, and generating reports.',
    awsIntegrations: {
      S3: 'File storage',
      SQS: 'Asynchronous processing',
      SNS: 'Notifications',
      Lambda: 'Background workflows',
    },
  },

  externalIntegrations: {
    description:
      'The platform integrates with external services for business operations.',
    supportedAreas: [
      'Inventory management',
      'Purchase orders',
      'Supplier workflows',
      'Document management',
    ],
  },

  auditAndCompliance: {
    description:
      'Audit information can be maintained for important business operations so ' +
      'that changes and actions can be tracked.',
  },
} as const;

// ─── Input / Output types ──────────────────────────────────────────────────────

/** Allowed category keys — matches top-level keys of PLATFORM_CAPABILITIES. */
export type CapabilityCategory = keyof typeof PLATFORM_CAPABILITIES;

export interface GetPlatformCapabilitiesInput {
  /**
   * Optional: narrow the response to a specific capability area.
   * Valid values: overview | manufacturingTechnologies | cadFileFormats |
   *               authAndAuthorization | supplierWorkflows | backgroundProcessing |
   *               externalIntegrations | auditAndCompliance
   * Omit to get all categories.
   */
  category?: CapabilityCategory;
}

export interface GetPlatformCapabilitiesOutput {
  source: 'makerverse.txt';          // Always cite the document source
  category: CapabilityCategory | 'all';
  capabilities: Partial<typeof PLATFORM_CAPABILITIES>;
}

// ─── Tool implementation ───────────────────────────────────────────────────────

/**
 * Return structured MakerVerse platform capability information.
 *
 * All data is sourced from data/makerverse.txt. No external calls are made.
 *
 * @param input  Optional category to filter the response
 */
export function getPlatformCapabilities(
  input: GetPlatformCapabilitiesInput
): GetPlatformCapabilitiesOutput {
  const { category } = input;

  if (category && category in PLATFORM_CAPABILITIES) {
    return {
      source: 'makerverse.txt',
      category,
      capabilities: { [category]: PLATFORM_CAPABILITIES[category] },
    };
  }

  // No category or unrecognised category → return everything
  return {
    source: 'makerverse.txt',
    category: 'all',
    capabilities: PLATFORM_CAPABILITIES,
  };
}


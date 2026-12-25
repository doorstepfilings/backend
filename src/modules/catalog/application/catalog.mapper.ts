import type { Service, ServiceCategory, ServiceDocument } from '@prisma/client';

export type ServiceCategoryRecord = ServiceCategory & {
  services?: Service[] | null;
  services_count?: number;
};
export type ServiceRecord = Service & {
  category?: ServiceCategoryRecord | null;
  documents?: ServiceDocument[] | null;
};

export function toServiceCategoryListItem(category: ServiceCategoryRecord) {
  return {
    id: category.id,
    category: category.name,
    slug: category.slug,
    icon: category.icon,
    description: category.description,
    services: Array.isArray(category.services)
      ? category.services.map((service) => ({
          id: service.id,
          name: service.name,
          slug: service.slug,
          short_description: service.shortDescription,
          description: service.longDescription ?? service.description,
          price: service.price,
          pricing_plans: service.pricingPlans,
          faqs: service.faqs,
          required_documents_list: service.requiredDocumentsList,
          link: service.link,
        }))
      : [],
  };
}

export function toServiceResource(service: ServiceRecord) {
  return {
    id: service.id,
    service_category_id: service.serviceCategoryId,
    name: service.name,
    slug: service.slug,
    short_description: service.shortDescription,
    description: service.description,
    long_description: service.longDescription,
    link: service.link,
    price: service.price,
    faqs: service.faqs ?? [],
    pricing_plans: service.pricingPlans ?? [],
    required_documents_list: service.requiredDocumentsList ?? [],
    extra_documents: service.extraDocuments ?? [],
    admin_notes: service.adminNotes,
    category: service.category
      ? {
          id: service.category.id,
          name: service.category.name,
          slug: service.category.slug,
          description: service.category.description,
          icon: service.category.icon,
        }
      : null,
    documents: Array.isArray(service.documents)
      ? service.documents.map(toServiceDocumentResource)
      : [],
  };
}

function toServiceDocumentResource(document: ServiceDocument) {
  return {
    id: document.id,
    service_id: document.serviceId,
    document_name: document.documentName,
    name: document.name,
    slug: document.slug,
    description: document.description,
    document_type: document.documentType,
    file_type: document.fileType,
    max_size: document.maxSize,
    is_required: document.isRequired,
    sort_order: document.sortOrder,
    metadata: document.metadata,
  };
}

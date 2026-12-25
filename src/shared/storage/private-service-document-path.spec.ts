import { privateServiceDocumentPath, isPrivateServiceStorageRequest, serviceDocumentFileName, validServiceDocumentContent } from './private-service-document-path';

describe('private document storage policy', () => {
  it.each(['/storage/service_documents/4/9/a.pdf','/%73torage/service_documents/4/9/a.pdf','/storage/%73ervice_documents/4/9/a.pdf','/storage/x/../service_documents/4/9/a.pdf','/STORAGE/SERVICE_DOCUMENTS/4/9/a.pdf'])('blocks static spelling %s', value=> {
    expect(isPrivateServiceStorageRequest(value)).toBe(true);
  });
  it('leaves public media paths unaffected',()=>expect(isPrivateServiceStorageRequest('/storage/media/logo.png')).toBe(false));
  it('rejects traversal and Windows alternate stream paths',()=> {
    expect(privateServiceDocumentPath('service_documents/4/9/a.pdf')).toBe('service_documents/4/9/a.pdf');
    for(const key of ['service_documents/4/9/../a.pdf','service_documents/4/9/..','service_documents/4/9/a.pdf:stream','service_documents/4/9/a\\b.pdf']) expect(privateServiceDocumentPath(key)).toBeNull();
  });
  it('generates unique safe storage names and rejects active content',()=> {
    const first=serviceDocumentFileName('../../return.pdf');
    const second=serviceDocumentFileName('../../return.pdf');
    expect(first?.displayName).toBe('return.pdf');
    expect(first?.storedName).not.toBe(second?.storedName);
    expect(serviceDocumentFileName('malicious.html')).toBeNull();
    expect(validServiceDocumentContent('pdf',Buffer.from('not a PDF'))).toBe(false);
    expect(validServiceDocumentContent('pdf',Buffer.from('%PDF-1.4 synthetic'))).toBe(true);
  });
});


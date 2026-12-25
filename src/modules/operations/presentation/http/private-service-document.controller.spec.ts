import { PrivateServiceDocumentController, canReadServiceDocument } from './private-service-document.controller';

const document = {
  uploadedById: 7, uploadedBy: {role:'user'}, documentType:'client',
  documentCategory:'other', fileName:'synthetic.pdf', status:'pending', isFinal:false,
  userService:{ userId:7, accountantId:8, user:{accountantId:8,rmId:9} },
};
describe('private service document authorization',()=>{
  it('checks pairwise owner and assignment instead of path owner',()=>{
    expect(canReadServiceDocument({id:7,role:'user'}, document)).toBe(true);
    expect(canReadServiceDocument({id:10,role:'user'}, document)).toBe(false);
    expect(canReadServiceDocument({id:8,role:'accountant'}, document)).toBe(true);
    expect(canReadServiceDocument({id:10,role:'accountant'}, document)).toBe(false);
    expect(canReadServiceDocument({id:9,role:'regional_manager'}, document)).toBe(true);
    expect(canReadServiceDocument({id:10,role:'regional_manager'}, document)).toBe(false);
    expect(canReadServiceDocument({id:1,role:'super_admin'}, document)).toBe(true);
  });
  it('hides internal documents from owner and RM',()=> {
    const internal={...document, documentType:'internal'};
    expect(canReadServiceDocument({id:7,role:'user'},internal)).toBe(false);
    expect(canReadServiceDocument({id:9,role:'regional_manager'},internal)).toBe(false);
    expect(canReadServiceDocument({id:8,role:'accountant'},internal)).toBe(true);
  });
  it('denies unowned or ambiguous records before touching storage', async()=>{
    const findMany = jest.fn().mockResolvedValue([document]);
    const instance = new PrivateServiceDocumentController({serviceRequestDocument:{findMany}} as never, {} as never);
    await expect(instance.download({user:{id:10,role:'user'}} as never,'service_documents/7/3/synthetic.pdf',{} as never)).rejects.toThrow('Document not found');
    findMany.mockResolvedValue([document,document]);
    await expect(instance.download({user:{id:7,role:'user'}} as never,'service_documents/7/3/synthetic.pdf',{} as never)).rejects.toThrow('Document not found');
  });
});


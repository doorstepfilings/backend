import { resolvePaymentServiceIds } from './payment-service-ids';
it('deduplicates positive service IDs, ignores null/negative/invalid legacy values',()=> {
  expect(resolvePaymentServiceIds({notes:{cart_item_ids:[1,'2','2',0,null,-3,'abc',true,'']},userServiceId:'3'})).toEqual([1,2,3]);
  expect(resolvePaymentServiceIds({userServiceId:null})).toEqual([]);
});

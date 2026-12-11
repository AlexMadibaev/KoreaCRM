import assert from 'node:assert/strict';
import test from 'node:test';
import { BarcodeFormat, MultiFormatReader, DecodeHintType, RGBLuminanceSource, HybridBinarizer, BinaryBitmap } from '@zxing/library';
import { cameraFormats, cameraUnavailable, cameraError } from '../src/camera-options.ts';

test('product camera accepts retail barcodes; cashier camera keeps its QR/EAN login formats', () => {
  for (const format of [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.CODE_128, BarcodeFormat.UPC_A]) assert(cameraFormats('product').includes(format));
  assert.deepEqual(cameraFormats('cashier'), [BarcodeFormat.QR_CODE, BarcodeFormat.EAN_13]);
  assert(cameraFormats('gift').includes(BarcodeFormat.QR_CODE));
});
test('camera failures explain HTTPS, denied permissions and manual fallback', () => {
  assert.match(cameraUnavailable(false, true), /HTTPS/);
  assert.match(cameraUnavailable(true, false), /не поддерживает/);
  assert.equal(cameraUnavailable(true, true), '');
  assert.match(cameraError({ name: 'NotAllowedError' }), /запрещён/);
  assert.match(cameraError({ name: 'NotFoundError' }), /не найдена/);
  assert.match(cameraError({ name: 'NotReadableError' }), /занята/);
});
test('the product camera decoder reads a real EAN-13 pattern and preserves every digit', () => {
  const code='4006381333931';
  const L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
  const G=['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
  const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'][Number(code[0])];
  let bits='000000000000101';
  for(let i=1;i<=6;i++) bits+=(parity[i-1]==='L'?L:G)[Number(code[i])];
  bits+='01010';
  for(let i=7;i<13;i++) bits+=L[Number(code[i])].replace(/[01]/g, b=>b==='0'?'1':'0');
  bits+='101000000000000';
  const width=bits.length*3, height=100, image=new Uint8ClampedArray(width*height);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) image[y*width+x]=bits[Math.floor(x/3)]==='1'?0:255;
  const reader=new MultiFormatReader();
  reader.setHints(new Map([[DecodeHintType.POSSIBLE_FORMATS,cameraFormats('product')]]));
  assert.equal(reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(image,width,height)))).getText(),code);
});

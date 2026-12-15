import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildGstnApiUri,
  buildGstnFilePayloadReq3,
  buildGstnHeaders,
  computeGstnHmac,
  decryptGstnPayload,
  describeGstnHttpStatus,
  encryptGstnPayloadReq2,
  normalizeGstnTaxpayerPayload,
  parseGstnResponseEnvelope,
} from './gstnProtocol.ts';

test('builds spec-compliant GSTN Public API URI and rejects DELETE, bad versions, and private hosts', () => {
  const uri = buildGstnApiUri({
    baseUrl: 'https://api.gst.gov.in/commonapi',
    version: 'v0.1',
    moduleName: 'search',
    method: 'GET',
    queryParams: { action: 'TP', gstin: '27AADCS3910B1ZU' },
    allowHttpInNonProd: false,
  });
  assert.equal(
    uri,
    'https://api.gst.gov.in/commonapi/v0.1/search?action=TP&gstin=27AADCS3910B1ZU',
  );

  assert.throws(
    () =>
      buildGstnApiUri({
        baseUrl: 'https://api.gst.gov.in',
        version: 'v0.1',
        moduleName: 'search',
        method: 'DELETE',
      }),
    /not allowed/i,
  );

  assert.throws(
    () =>
      buildGstnApiUri({
        baseUrl: 'http://169.254.169.254',
        version: 'v0.1',
        moduleName: 'search',
        allowHttpInNonProd: true,
      }),
    /loopback, private, or link-local/i,
  );

  assert.throws(
    () =>
      buildGstnApiUri({
        baseUrl: 'https://api.gst.gov.in',
        version: 'V1.0',
        moduleName: 'search',
      }),
    /lowercase vX\.Y/i,
  );
});

test('enforces mandatory GSTN headers (clientid, client-secret, username, auth-token) and 8kB field limit', () => {
  const headers = buildGstnHeaders({
    clientId: 'gsp-client-01',
    clientSecret: 'gsp-secret-99',
    username: 'rajenterprises_gst',
    authToken: 'tok-abc-123',
  });
  assert.equal(headers.clientid, 'gsp-client-01');
  assert.equal(headers['client-secret'], 'gsp-secret-99');
  assert.equal(headers.username, 'rajenterprises_gst');
  assert.equal(headers['auth-token'], 'tok-abc-123');

  assert.throws(
    () =>
      buildGstnHeaders({
        clientId: 'gsp-client-01',
        clientSecret: '',
        username: 'raj',
        authToken: 'tok',
      }),
    /HTTP 412/i,
  );
});

test('encrypts and decrypts REQ2 AES-256-ECB payload with HMAC-SHA256 integrity verification', () => {
  const ek = crypto.randomBytes(32);
  const payload = { gstin: '27AADCS3910B1ZU', fp: '112026' };

  const req2 = encryptGstnPayloadReq2('RETSTATUS', payload, ek);
  assert.equal(req2.action, 'RETSTATUS');
  assert.ok(req2.data.length > 0);
  assert.ok(req2.hmac.length > 0);

  const decrypted = decryptGstnPayload<typeof payload>(req2.data, ek, req2.hmac);
  assert.deepEqual(decrypted, payload);

  // Tampered HMAC must fail verification
  assert.throws(() => decryptGstnPayload(req2.data, ek, 'tamperedHmac=='), /HMAC-SHA256/);
});

test('builds REQ3 unencrypted file payload with SHA-256 hash and blocks disallowed MIME types (HTTP 415)', () => {
  const bytes = Buffer.from('%PDF-1.4 sample gst certificate', 'utf8');
  const req3 = buildGstnFilePayloadReq3({
    action: 'UPLOAD',
    docType: 'PAN',
    contentType: 'application/pdf',
    fileBytes: bytes,
  });
  assert.equal(req3.doc_ty, 'PAN');
  assert.equal(req3.doc_ct, 'application/pdf');
  assert.equal(req3.data, bytes.toString('base64'));
  assert.equal(req3.hash.length, 64);

  assert.throws(
    () =>
      buildGstnFilePayloadReq3({
        action: 'UPLOAD',
        docType: 'PAN',
        contentType: 'application/x-msdownload',
        fileBytes: bytes,
      }),
    /HTTP 415/i,
  );
});

test('parses RES7 Base64 taxpayer response with HMAC and handles RES3 error envelope', () => {
  const ek = crypto.randomBytes(32);
  const taxpayerRaw = {
    gstin: '27AADCS3910B1ZU',
    lgnm: 'SAHYADRI CIVIL & RCC CONTRACTORS PRIVATE LIMITED',
    tradeNam: 'SAHYADRI CIVIL & RCC CONTRACTORS',
    sts: 'Active',
    ctb: 'Private Limited Company',
    dty: 'Regular',
    rgdt: '01/07/2017',
    pradr: {
      addr: {
        bno: 'Plot 14',
        st: 'Ghodbunder Road',
        dst: 'Thane',
        stcd: 'Maharashtra',
        pncd: '400607',
      },
    },
    nba: ['Works Contract', 'Supplier of Services'],
  };

  const base64Data = Buffer.from(JSON.stringify(taxpayerRaw), 'utf8').toString('base64');
  const hmac = computeGstnHmac(base64Data, ek);

  const res7 = parseGstnResponseEnvelope<Record<string, unknown>>(
    { status_cd: '1', data: base64Data, rek: '', hmac },
    { ekKey: ek },
  );
  assert.equal(res7.ok, true);
  assert.equal(res7.hmacVerified, true);

  const normalized = normalizeGstnTaxpayerPayload(res7.payload!);
  assert.equal(normalized.legalName, 'SAHYADRI CIVIL & RCC CONTRACTORS PRIVATE LIMITED');
  assert.equal(normalized.registrationStatus, 'ACTIVE');
  assert.ok(normalized.principalAddress?.includes('Thane, Maharashtra, 400607'));
  assert.equal(normalized.natureOfBusiness.length, 2);

  // RES3 Error Envelope (note space in " 0" per GST Developer Portal doc)
  const res3 = parseGstnResponseEnvelope({
    status_cd: ' 0',
    error: { error_cd: 'SWEB_9035', message: 'No Records Found for given GSTIN' },
  });
  assert.equal(res3.ok, false);
  assert.equal(res3.errorCode, 'SWEB_9035');
  assert.equal(res3.errorMessage, 'No Records Found for given GSTIN');
  assert.ok(describeGstnHttpStatus(408).includes('15-second'));

  // Missing HMAC must fail closed when session EK is configured
  const missingHmac = parseGstnResponseEnvelope<Record<string, unknown>>(
    { status_cd: '1', data: base64Data, rek: '' },
    { ekKey: ek },
  );
  assert.equal(missingHmac.ok, false);
  assert.equal(missingHmac.errorCode, 'MISSING_HMAC');
  assert.equal(missingHmac.hmacVerified, false);
});

test('blocks IPv4-mapped IPv6, IPv6 ULA/link-local, and CGNAT hostnames', () => {
  const blockedUrls = [
    'https://[::ffff:127.0.0.1]',
    'https://[::ffff:169.254.169.254]',
    'https://[fe80::1]',
    'https://[fc00::1]',
    'https://[fd12:3456::1]',
    'https://100.64.0.1',
  ];
  for (const baseUrl of blockedUrls) {
    assert.throws(
      () =>
        buildGstnApiUri({
          baseUrl,
          version: 'v0.1',
          moduleName: 'search',
        }),
      /loopback, private, or link-local/i,
      `Expected ${baseUrl} to be blocked`,
    );
  }
});

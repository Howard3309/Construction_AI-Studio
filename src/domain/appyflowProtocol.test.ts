import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APPYFLOW_DEFAULT_BASE_URL,
  APPYFLOW_ENDPOINTS,
  buildAppyflowEndpointUrl,
  formatGstrReturnPeriod,
  isValidHsnOrSacCode,
  isValidIndianFinancialYear,
  parseAppyflowFilingDetailsResponse,
  parseAppyflowFilingFrequencyResponse,
  parseAppyflowHsnResponse,
  parseAppyflowVerifyGstResponse,
} from './appyflowProtocol.ts';

test('validates Appyflow HTTPS endpoint URLs and blocks HTTP or internal hosts', () => {
  const url = buildAppyflowEndpointUrl(APPYFLOW_DEFAULT_BASE_URL, APPYFLOW_ENDPOINTS.verifyGst);
  assert.equal(url, 'https://appyflow.in/api/verifyGST');

  // If APPYFLOW_API_BASE_URL is configured as the full endpoint URL, normalize cleanly without duplicating /api/...
  assert.equal(
    buildAppyflowEndpointUrl('https://appyflow.in/api/verifyGST', APPYFLOW_ENDPOINTS.verifyGst),
    'https://appyflow.in/api/verifyGST',
  );
  assert.equal(
    buildAppyflowEndpointUrl('https://appyflow.in/api/verifyGST', APPYFLOW_ENDPOINTS.hsnCodeDetails),
    'https://appyflow.in/api/hsn_code_details',
  );

  assert.throws(
    () => buildAppyflowEndpointUrl('http://appyflow.in', APPYFLOW_ENDPOINTS.verifyGst),
    /HTTPS/i,
  );
  assert.throws(
    () => buildAppyflowEndpointUrl('https://127.0.0.1', APPYFLOW_ENDPOINTS.verifyGst),
    /private|loopback/i,
  );
  assert.throws(
    () => buildAppyflowEndpointUrl('https://169.254.169.254', APPYFLOW_ENDPOINTS.hsnCodeDetails),
    /link-local|private/i,
  );
});

test('validates Indian GST Financial Year (YYYY-YY) and HSN/SAC code formats', () => {
  assert.equal(isValidIndianFinancialYear('2019-20'), true);
  assert.equal(isValidIndianFinancialYear('2025-26'), true);
  assert.equal(isValidIndianFinancialYear('2026-27'), true);
  assert.equal(isValidIndianFinancialYear('2019-21'), false);
  assert.equal(isValidIndianFinancialYear('2015-16'), false); // Pre-GST
  assert.equal(isValidIndianFinancialYear('2025'), false);

  assert.equal(isValidHsnOrSacCode('6110'), true);
  assert.equal(isValidHsnOrSacCode('998319'), true);
  assert.equal(isValidHsnOrSacCode('9954'), true);
  assert.equal(isValidHsnOrSacCode('72142000'), true);
  assert.equal(isValidHsnOrSacCode('61A0'), false);
  assert.equal(isValidHsnOrSacCode('1'), false);
});

test('parses Appyflow /api/verifyGST taxpayerInfo response accurately', () => {
  const sample = {
    error: false,
    taxpayerInfo: {
      ctj: 'RANGE-IV',
      pradr: {
        ntr: 'Office / Sale Office',
        addr: {
          stcd: 'Punjab',
          pncd: '141008',
          dst: 'Ludhiana',
          st: 'Street no 1',
          bno: '3018 Shop no 5',
          loc: 'Ganesh Nagar',
        },
      },
      tradeNam: 'AppyFlow Technologies',
      lgnm: 'DISHANT MAHAJAN',
      panNo: 'DOXPM4071K',
      cxdt: '',
      ctb: 'Proprietorship',
      rgdt: '17/12/2019',
      dty: 'Regular',
      lstupdt: '17/12/2019',
      nba: ['Office / Sale Office', 'Supplier of Services'],
      stj: 'Ludhiana 3 - Ward No.54',
      stjCd: 'PB223',
      ctjCd: 'ZD0304',
      adadr: [
        {
          ntr: 'Warehouse / Depot',
          addr: { bno: 'Plot 14', loc: 'Focal Point', dst: 'Ludhiana', stcd: 'Punjab', pncd: '141010' },
        },
      ],
      gstin: '03DOXPM4071K1ZE',
      sts: 'Active',
    },
    filing: [],
    compliance: { filingFrequency: 'Monthly' },
  };

  const parsed = parseAppyflowVerifyGstResponse(sample, '03DOXPM4071K1ZE');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.isSandboxSample, false);
  assert.equal(parsed.gstinMismatch, false);
  assert.equal(parsed.returnedGstin, '03DOXPM4071K1ZE');
  assert.equal(parsed.taxpayer?.legalName, 'DISHANT MAHAJAN');
  assert.equal(parsed.taxpayer?.tradeName, 'AppyFlow Technologies');
  assert.equal(parsed.taxpayer?.panNumber, 'DOXPM4071K');
  assert.equal(parsed.taxpayer?.registrationStatus, 'ACTIVE');
  assert.equal(parsed.taxpayer?.stateJurisdictionCode, 'PB223');
  assert.equal(parsed.taxpayer?.centralJurisdictionCode, 'ZD0304');
  assert.equal(parsed.taxpayer?.principalPlaceNature, 'Office / Sale Office');
  assert.equal(parsed.taxpayer?.principalAddressParts?.pincode, '141008');
  assert.equal(parsed.taxpayer?.additionalPlaces.length, 1);
  assert.equal(parsed.taxpayer?.complianceFilingFrequency, 'Monthly');
  assert.equal(parsed.taxpayer?.lastUpdated, '17/12/2019');
  assert.ok(parsed.taxpayer?.principalAddress?.includes('Ludhiana'));

  // Detect Appyflow free-sandbox sample record returned for a different requested GSTIN
  const sandboxSample = {
    ...sample,
    message:
      'Kindly use paid credits for GST verification in production. Free credits are meant only for testing in sandbox. Link to buy credits: https://dashboard.gstapi.appyflow.in/#/app/buy-credits',
  };
  const mismatched = parseAppyflowVerifyGstResponse(sandboxSample, '36AESFS9919L1ZW');
  assert.equal(mismatched.ok, true);
  assert.equal(mismatched.isSandboxSample, true);
  assert.equal(mismatched.gstinMismatch, true);
  assert.equal(mismatched.returnedGstin, '03DOXPM4071K1ZE');
  assert.ok(mismatched.providerMessage?.includes('paid credits'));

  // Detect free-sandbox message even when requested GSTIN happens to match sample GSTIN
  const sameGstinSandbox = parseAppyflowVerifyGstResponse(sandboxSample, '03DOXPM4071K1ZE');
  assert.equal(sameGstinSandbox.ok, true);
  assert.equal(sameGstinSandbox.isSandboxSample, true);
  assert.equal(sameGstinSandbox.gstinMismatch, false);

  const errParsed = parseAppyflowVerifyGstResponse({ error: true, message: 'Invalid key_secret' });
  assert.equal(errParsed.ok, false);
  assert.equal(errParsed.errorMessage, 'Invalid key_secret');
});

test('parses Appyflow /api/GST/filing-details EFiledlist and formats MMYYYY periods', () => {
  assert.equal(formatGstrReturnPeriod('012020'), 'Jan 2020');
  assert.equal(formatGstrReturnPeriod('092019'), 'Sep 2019');

  const parsed = parseAppyflowFilingDetailsResponse({
    error: false,
    EFiledlist: [
      {
        arn: 'AA030120371198N',
        dof: '24-02-2020',
        mof: 'ONLINE',
        ret_prd: '012020',
        rtntype: 'GSTR3B',
        status: 'Filed',
      },
      {
        arn: 'AA0309193512156',
        dof: '20-10-2019',
        mof: 'ONLINE',
        ret_prd: '092019',
        rtntype: 'GSTR3B',
        status: 'Filed',
        valid: 'Y',
      },
    ],
  });

  assert.equal(parsed.ok, true);
  assert.equal(parsed.filings.length, 2);
  assert.equal(parsed.filings[0].arn, 'AA030120371198N');
  assert.equal(parsed.filings[0].returnPeriodLabel, 'Jan 2020');
  assert.equal(parsed.filings[1].valid, 'Y');
});

test('parses Appyflow /api/GST/filing-frequency Q1–Q4 M/Q preferences', () => {
  const parsed = parseAppyflowFilingFrequencyResponse({
    error: false,
    response: [
      { preference: 'M', quarter: 'Q1' },
      { preference: 'Q', quarter: 'Q2' },
      { preference: 'Q', quarter: 'Q3' },
      { preference: 'M', quarter: 'Q4' },
    ],
  });

  assert.equal(parsed.ok, true);
  assert.equal(parsed.quarters.length, 4);
  assert.equal(parsed.quarters[0].preferenceLabel, 'Monthly (M)');
  assert.equal(parsed.quarters[1].preferenceLabel, 'Quarterly (QRMP)');
});

test('parses Appyflow /api/hsn_code_details for HSN goods and SAC services', () => {
  const parsedHsn = parseAppyflowHsnResponse({
    cess: '',
    chapter_name: 'Articles of apparel and clothing accessories, knitted or crocheted',
    chapter_number: 61,
    description: 'JERSEYS, PULLOVERS, CARDIGANS',
    effective_date: '01/07/2017',
    error: false,
    hsn_code: '6110',
    rate: '5/12',
    rate_revision: '5% 12%',
    type: 'HSN',
  });

  assert.equal(parsedHsn.ok, true);
  assert.equal(parsedHsn.details?.codeType, 'HSN');
  assert.equal(parsedHsn.details?.chapterNumber, 61);
  assert.deepEqual(parsedHsn.details?.parsedRatesPercent, [5, 12]);
  assert.equal(parsedHsn.details?.cess, 'Nil');

  const parsedSac = parseAppyflowHsnResponse({
    cess: 'Nil Provided that Director (Sports) certifies...',
    chapter_name: 'Services',
    chapter_number: 99,
    description: 'OTHER INFORMATION TECHNOLOGY SERVICES N.E.C',
    effective_date: '1/10/2019 1/07/2017',
    error: false,
    hsn_code: '998319',
    rate: '5/12/18',
    rate_revision: '12% 5% 18%',
    type: 'SAC',
  });

  assert.equal(parsedSac.ok, true);
  assert.equal(parsedSac.details?.codeType, 'SAC');
  assert.deepEqual(parsedSac.details?.parsedRatesPercent, [5, 12, 18]);
});

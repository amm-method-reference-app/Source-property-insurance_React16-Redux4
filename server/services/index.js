'use strict';

const { createAuthService } = require('./auth');
const { createAuditService } = require('./audit');
const { createCustomerService } = require('./customers');
const { createPolicyService } = require('./policies');
const { createClaimService } = require('./claims');
const { createBillingService } = require('./billing');
const { createReportService } = require('./reports');
const { createUnderwritingService } = require('./underwriting');
const { createReinsuranceService } = require('./reinsurance');
const { createDocumentService } = require('./documents');
const { createWorkflowService } = require('./workflow');
const { createCorrespondenceService } = require('./correspondence');

/** Wires every service to one database handle, config and clock. Routes receive this object. */
function createServices({ db, config, clock, logger }) {
  const services = {};
  services.audit = createAuditService({ db, clock });
  services.auth = createAuthService({ db, config, clock, logger });
  services.customers = createCustomerService({ db, config, clock });
  services.policies = createPolicyService({ db, config, clock });
  services.claims = createClaimService({ db, config, clock });
  services.billing = createBillingService({ db, config, clock });
  services.reports = createReportService({ db, config, clock });
  services.underwriting = createUnderwritingService({ db, config, clock });
  services.reinsurance = createReinsuranceService({ db, config, clock });
  services.documents = createDocumentService({ db, config, clock });
  services.workflow = createWorkflowService({ db, config, clock });
  services.correspondence = createCorrespondenceService({ db, config, clock });
  return services;
}

module.exports = { createServices };

const { tokenFor } = require('../lib/mobileAuth');

const fail = (res, message, status = 400) => res.status(status).json({ message });
exports.requireAdmin = (req, res, next) => (req.session?.admin ? next() : fail(res, 'Administrator login required.', 401));
exports.requireCustomer = (req, res, next) => (req.session?.customer ? next() : fail(res, 'Please sign in.', 401));
exports.ok = (res, data, status = 200) => {
  const body = { data };
  const req = res.req;
  // Mobile app sign-in: also hand back the session token (the website ignores it).
  if (req && req.get('x-client') === 'mobile' && /^\/(login|register)$/.test(req.path) && req.session && (req.session.customer || req.session.driver || req.session.admin)) body.token = tokenFor(req);
  res.status(status).json(body);
};
exports.fail = fail;

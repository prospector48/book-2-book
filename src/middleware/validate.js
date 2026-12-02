const { z } = require('zod');

// validate({ body: schema, query: schema, params: schema })
// Parsed (and cleaned) values replace req.body / req.validatedQuery / req.params.
// Unknown body fields are stripped, so clients cannot sneak in e.g. "role".
function validate(schemas) {
  return (req, res, next) => {
    try {
      if (schemas.params) req.params = schemas.params.parse(req.params);
      if (schemas.query) req.validatedQuery = schemas.query.parse(req.query);
      if (schemas.body) req.body = schemas.body.parse(req.body ?? {});
      next();
    } catch (err) {
      next(err); // ZodError is turned into a 400 by errorHandler
    }
  };
}

const uuid = (label = 'id') => z.string({ required_error: `${label} is required` }).uuid(`${label} must be a valid UUID`);
const idParams = z.object({ id: uuid('id') });

module.exports = { validate, uuid, idParams, z };

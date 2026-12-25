# Auth module

Implement JWT verification and role/resource policy here. Required roles are `customer`, `restaurant`, `rider` and `admin`. Evaluator actors must be provisioned only via the guarded evaluation endpoint. Never trust a resource ID from the URL without checking the authenticated principal's ownership/role.

// api-svc/middleware/adminAuth.js
// Protects admin-only routes (zones, holidays).
// Pass header: x-admin-key: <ADMIN_SECRET_KEY>

module.exports = (req, res, next) => {
    const key = req.headers['x-admin-key'];
    if (!key || key !== process.env.ADMIN_SECRET_KEY) {
        return res.status(403).json({ error: 'Forbidden' });
    }
    next();
};
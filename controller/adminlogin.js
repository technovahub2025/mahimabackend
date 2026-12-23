const jwt = require("jsonwebtoken");

const ADMIN_EMAIL = process.env.ADMIN_LOGIN_EMAIL || "";
const ADMIN_PASSWORD = process.env.ADMIN_LOGIN_PASSWORD || "";

const adminlogin = async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    
    // If this isn't the admin email, let the normal user login handler run.
    if (email !== ADMIN_EMAIL) {
      return next();
    }

    // ✅ Check admin credentials
    if (password === ADMIN_PASSWORD) {
      if (!process.env.JWT_SECRET) {
        return res.status(500).json({
          success: false,
          message: "JWT secret not configured",
        });
      }

      const token = jwt.sign(
        {
          id: "admin-id",
          email: ADMIN_EMAIL,
          role: "admin",
        },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
      );

      return res.status(200).json({
        success: true,
        message: "Admin login successful",
        token,
        user: {
          email: ADMIN_EMAIL,
          role: "admin",
        },
      });
    }

    // ❌ Invalid admin credentials
    return res.status(401).json({
      success: false,
      message: "Invalid admin email or password",
    });

  } catch (error) {
    console.error("Admin login error:", error?.name || "request error");
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

module.exports = adminlogin;

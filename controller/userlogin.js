const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const User = require("../model/authmodel");

const login = async (req, res) => {
  try {
    const { email: rawEmail, password } = req.body || {};
    const email = String(rawEmail || "").trim().toLowerCase();

    if (!email || !password || !/^\S+@\S+\.\S+$/.test(email)) {
      return res.status(400).json({ message: "Invalid email or password" });
    }

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(400).json({ message: "Invalid email or password" });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(400).json({ message: "Invalid email or password" });
    }

    
    const token = jwt.sign(
      {
        id: user._id,
        email: user.email,
        role: user.role || "user",
      },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.status(200).json({
      message: "Login successful",
      token,
      user,
    });

  } catch (error) {
    console.error("User login error:", error?.name || "request error");
    res.status(500).json({ message: "Unable to log in" });
  }
};

module.exports = login ;

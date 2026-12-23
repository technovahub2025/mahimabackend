const bcrypt = require("bcryptjs");
const User = require("../model/authmodel");

const register = async (req, res) => {
  try {
    const { name, email: rawEmail, phone, password } = req.body || {};
    const email = String(rawEmail || "").trim().toLowerCase();

    // Validation
    if (!name || !email || !phone || !password || !/^\S+@\S+\.\S+$/.test(email) || !/^[+\d\s()./-]{8,20}$/.test(String(phone))) {
      return res.status(400).json({ message: "All fields are required" });
    }

    // Check existing user
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: "Email already registered" });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Save user
    const user = new User({
      name,
      email,
      phone,
      password: hashedPassword,
      role: "user"
    });

    await user.save();

    res.status(201).json({
      message: "User registered successfully",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role
      }
    });

  } catch (error) {
    res.status(500).json({
      message: "Registration failed",
      error: "Unable to register user"
    });
  }
};

module.exports =  register ;

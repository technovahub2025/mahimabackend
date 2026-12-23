const { Resend } = require("resend");
const otpGenerator = require("otp-generator");
const User = require("../model/authmodel");
const { getEmailConfig, getEmailMissingConfiguration } = require("../config/email");

const sendOtp = async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();

    // Validation
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
      return res.status(400).json({ message: "Email is required" });
    }

    // Check user
    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Generate OTP
    const otp = otpGenerator.generate(6, {
      upperCaseAlphabets: false,
      specialChars: false,
      lowerCaseAlphabets: false,
    });

    // Save OTP in DB
    user.otp = otp;
    user.otpExpiry = Date.now() + 5 * 60 * 1000; // 5 minutes
    await user.save();

    const config = getEmailConfig();
    const missingConfiguration = getEmailMissingConfiguration(config);
    if (!config.enabled || missingConfiguration.length > 0) {
      return res.status(503).json({ message: "Email service is not configured" });
    }
    const resend = new Resend(config.apiKey);


    // Email content
    const mailOptions = {
      from: config.fromAddress,
      to: email,
      subject: "Your OTP Code",
      text: `Your OTP is ${otp}. It is valid for 5 minutes.`,
    };

    // Send mail
    const result = await resend.emails.send(mailOptions);
    if (result?.error) throw new Error(result.error.message || "Resend email request failed");

    res.status(200).json({
      message: "OTP sent successfully",
    });

  } catch (error) {
    res.status(500).json({
      message: "Failed to send OTP",
      error: "Unable to send OTP",
    });
  }
};

module.exports = { sendOtp };

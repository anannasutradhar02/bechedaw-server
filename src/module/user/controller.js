import {
  getAllUsers,
  getUserByEmail,
  getUserById,
  updateUserRole,
  upsertUser,
} from "./model.js";

export async function handleSyncUser(req, res) {
  try {
    const email = req.user?.email || req.body?.email;
    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    const user = await upsertUser(req.db, {
      email,
      name: req.user?.name || req.body?.name || "",
      image: req.user?.picture || req.body?.image || "",
    });

    res.status(200).json({ message: "User synced", user });
  } catch (error) {
    res.status(500).json({ message: "Failed to sync user", error: error.message });
  }
}

export async function handleGetMe(req, res) {
  try {
    const email = req.user?.email;
    if (!email) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const user = await getUserByEmail(req.db, email);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json({ user });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch profile", error: error.message });
  }
}

export async function handleGetAllUsers(req, res) {
  try {
    const users = await getAllUsers(req.db);
    res.status(200).json({ users });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch users", error: error.message });
  }
}

export async function handleGetUserById(req, res) {
  try {
    const user = await getUserById(req.db, req.params.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.status(200).json({ user });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch user", error: error.message });
  }
}

export async function handleUpdateUserRole(req, res) {
  try {
    const { role } = req.body;
    const allowedRoles = ["buyer", "seller", "admin"];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }

    const user = await updateUserRole(req.db, req.params.id, role);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json({ message: "Role updated", user });
  } catch (error) {
    res.status(500).json({ message: "Failed to update role", error: error.message });
  }
}
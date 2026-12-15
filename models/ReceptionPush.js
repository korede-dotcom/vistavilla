'use strict';
const {DataTypes} = require('sequelize');
const db = require('../config/connectDB');

exports.PushKey = db.define('push_key', {
  id: {type: DataTypes.INTEGER, primaryKey: true},
  publicKey: {type: DataTypes.TEXT, allowNull: false},
  privateKey: {type: DataTypes.TEXT, allowNull: false}
});
exports.PushDevice = db.define('push_device', {
  id: {type: DataTypes.STRING(64), primaryKey: true},
  userId: {type: DataTypes.UUID, allowNull: false},
  subscription: {type: DataTypes.JSON, allowNull: false}
});

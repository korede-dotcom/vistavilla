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

exports.ReceptionAlert = db.define('reception_alert', {
  userId: {type: DataTypes.UUID, allowNull: false},
  threadId: DataTypes.INTEGER,
  messageId: DataTypes.INTEGER,
  eventId: DataTypes.STRING,
  title: {type: DataTypes.STRING, allowNull: false},
  body: {type: DataTypes.TEXT, allowNull: false},
  read: {type: DataTypes.BOOLEAN, defaultValue:false, allowNull:false}
}, {indexes:[{fields:['userId','read','id']},{fields:['userId','id']}]});

exports.StaffThread = db.define('staff_thread', {
  subject: {type:DataTypes.STRING(100),allowNull:false},
  members: {type:DataTypes.ARRAY(DataTypes.UUID),allowNull:false},
  lastMessage: {type:DataTypes.STRING(160),allowNull:false}
});
exports.StaffMessage = db.define('staff_message', {
  threadId: {type:DataTypes.INTEGER,allowNull:false},
  authorId: {type:DataTypes.UUID,allowNull:false},
  author: {type:DataTypes.STRING,allowNull:false},
  text: {type:DataTypes.TEXT,allowNull:false},
  hasPhoto: {type:DataTypes.BOOLEAN,allowNull:false},
  photo: DataTypes.BLOB
}, {indexes:[{fields:['threadId','id']}]});

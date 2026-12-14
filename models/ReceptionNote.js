'use strict';
const {DataTypes} = require('sequelize');
module.exports = require('../config/connectDB').define('reception_note', {
  note_date: {type:DataTypes.DATEONLY, allowNull:false},
  body: {type:DataTypes.TEXT, allowNull:false},
  author_id: {type:DataTypes.STRING, allowNull:false},
  author_name: {type:DataTypes.STRING, allowNull:false}
}, {updatedAt:false, indexes:[{fields:['note_date','id']}]});

'use strict';

const path = require('path');
const fs = require('fs');
const HtmlWebpackPlugin = require('html-webpack-plugin');

// The stylesheet is inlined into the page so no CSS loader is needed.
const css = fs.readFileSync(path.resolve(__dirname, 'client/src/styles/app.css'), 'utf8');

// Builds the browser client into dist/, which the Express server serves from the same origin.
module.exports = {
  mode: process.env.NODE_ENV === 'development' ? 'development' : 'production',
  entry: path.resolve(__dirname, 'client/src/index.js'),
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'app.[contenthash:8].js',
    publicPath: '/',
  },
  devtool: 'source-map',
  module: {
    rules: [{ test: /\.js$/, exclude: /node_modules/, use: 'babel-loader' }],
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: path.resolve(__dirname, 'client/index.html'),
      title: 'PropertyInsurance Demo (synthetic data)',
      templateParameters: { css },
    }),
  ],
  performance: { hints: false },
};
